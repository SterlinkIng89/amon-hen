package backend

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/oauth2"
	youtube "google.golang.org/api/youtube/v3"
)

// App struct
type App struct {
	ctx        context.Context
	streamPort atomic.Int32
	streamMu   sync.Mutex
	streamSrv  *http.Server
	cacheDir   string
	configPath string
	config     Config
	configMu   sync.RWMutex
	db         *DB
	// Cached YouTube service — reused across API calls to avoid redundant token refreshes
	ytSvc         *youtube.Service
	ytTokenSource oauth2.TokenSource
	ytSvcMu       sync.Mutex
	// Folder watcher — watches configured folders for new video files
	watcher *FolderWatcher
	// Active uploads tracking
	uploadsMu sync.Mutex
	playlistOpMu sync.Mutex
	uploads   map[string]context.CancelFunc
	// Active editor background jobs tracking
	editJobsMu       sync.Mutex
	editJobs         map[string]*editJobEntry
	editJobsWG       sync.WaitGroup
	editShuttingDown bool
	editProgressEmit func(EditProgress)
	editQueueMu      sync.Mutex
	editQueue        *editQueueState
	editQueueEmit    func([]EditQueueItem)
	// Per-canonical-path ownership leases for editing vs media operations.
	// Never hold editGuardMu across I/O or while acquiring uploadsMu or db.mu.
	editGuardMu     sync.Mutex
	editGuardLeases map[string]*editPathLease
	// Unresolved edit recovery errors keyed by canonical normalized path.
	editRecoveryMu     sync.RWMutex
	editRecoveryErrors map[string]string
	// thumbSem limits concurrent ffmpeg/ffprobe processes for thumbnail generation.
	// Prevents CPU saturation when many clips are loaded at once.
	thumbSem chan struct{}
	// mediaEpochMu guards mediaEpochs and atomic commit/invalidation of generated
	// thumbnail, preview, and duration caches so late in-flight work for an old
	// revision cannot repopulate invalidated entries.
	mediaEpochMu sync.Mutex
	mediaEpochs  map[string]uint64
	// analysisProbes caches validated duration and audio-track metadata by edit
	// source revision for analysis requests only.
	analysisProbes analysisProbeCache
	// analysis optionally coordinates background analysis and foreground editor preemption.
	analysis *analysisQueue
	// analysisService owns opt-in background discovery and activity yielding.
	analysisService *analysisService
}

// NewApp creates a new App application struct
func NewApp() *App {
	a := &App{
		uploads: make(map[string]context.CancelFunc),
	}
	a.initCache()
	return a
}

// NewTestApp creates an App configured for unit testing with a custom cache directory.
func NewTestApp(cacheDir string) *App {
	a := &App{
		cacheDir:   cacheDir,
		configPath: filepath.Join(cacheDir, "config.json"),
		thumbSem:   make(chan struct{}, 2),
		uploads:    make(map[string]context.CancelFunc),
	}
	_ = os.MkdirAll(filepath.Join(cacheDir, "thumbs"), 0755)
	_ = os.MkdirAll(filepath.Join(cacheDir, "previews"), 0755)
	_ = os.MkdirAll(filepath.Join(cacheDir, "durations"), 0755)
	return a
}

// Startup is called when the app starts
func (a *App) Startup(ctx context.Context) {
	initSessionLogger()
	a.ctx = ctx
	a.initConfig()
	if err := a.initDB(); err != nil {
		fmt.Println("Failed to init database:", err)
	} else if a.db != nil {
		if err := a.db.MarkStaleUploadsInterrupted(); err != nil {
			appLog("[App] Failed to mark stale uploads interrupted: %v", err)
		}
	}
	a.initCache()
	if err := a.recoverVideoEdits(); err != nil {
		appLog("[App] Video edit recovery completed with unresolved issues: %v", err)
	}
	a.analysisService = newAnalysisService(a)
	a.analysis = a.analysisService.queue
	a.analysisService.start()
	a.startStreamServer()
	a.startWatcher()
	a.syncAutoLaunchPath()

	appLog("[App] Startup complete")

	// Auto-sync in background — but only if last sync was more than 12 hours ago
	// to avoid burning YouTube API quota on every app launch.
	go func() {
		time.Sleep(2 * time.Second)
		if !a.IsYouTubeAuthed() {
			return
		}
		status, err := a.GetSyncStatus()
		if err != nil {
			return
		}
		lastSync, _ := status["lastSync"].(int64)
		if lastSync > 0 && time.Since(time.Unix(lastSync, 0)) < 12*time.Hour {
			fmt.Printf("Skipping auto-sync: last sync was %s ago\n", time.Since(time.Unix(lastSync, 0)).Round(time.Minute))
			return
		}
		a.SyncChannelData()
	}()
}

// Shutdown is called when the app is closing.
func (a *App) Shutdown(ctx context.Context) {
	a.stopWatcher()
	a.stopEditJobs()
	if a.analysisService != nil {
		a.analysisService.stop()
	} else if a.analysis != nil {
		a.analysis.stop()
	}
	a.streamMu.Lock()
	if a.streamSrv != nil {
		_ = a.streamSrv.Shutdown(ctx)
		a.streamSrv = nil
		a.streamPort.Store(0)
	}
	a.streamMu.Unlock()
	closeSessionLogger()
}

// LogFrontendEvent allows the frontend (React) to write directly to the session log file.
// This is exposed to Wails.
func (a *App) LogFrontendEvent(msg string) {
	appLog("[Frontend] %s", msg)
}

// CacheHandler exposes the cache directory over HTTP to the Wails frontend.
func (a *App) CacheHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/cache/") {
			rel := strings.TrimPrefix(r.URL.Path, "/cache/")
			filePath := filepath.Join(a.cacheDir, filepath.FromSlash(rel))
			http.ServeFile(w, r, filePath)
			return
		}
		http.NotFound(w, r)
	})
}

// InitTestDB initializes a database at a specific path for testing
func (a *App) InitTestDB(dbPath string) error {
	conn, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return fmt.Errorf("failed to open test database: %w", err)
	}
	a.db = &DB{conn: conn}
	return a.db.migrate()
}

// GetDB returns the underlying SQL DB connection (primarily for testing and internal operations)
func (a *App) GetDB() *sql.DB {
	if a.db == nil {
		return nil
	}
	return a.db.conn
}

