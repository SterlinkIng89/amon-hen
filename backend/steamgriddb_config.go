package backend

import (
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// SaveSteamGridDBAPIKey saves the user's SteamGridDB API key.
func (a *App) SaveSteamGridDBAPIKey(key string) error {
	a.configMu.Lock()
	a.config.SteamGridDBAPIKey = strings.TrimSpace(key)
	a.configMu.Unlock()
	if err := a.saveConfig(); err != nil {
		return err
	}
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "steamgriddb:key-updated")
	}
	return nil
}

// GetSteamGridDBAPIKey returns the current SteamGridDB API key.
func (a *App) GetSteamGridDBAPIKey() string {
	a.configMu.RLock()
	defer a.configMu.RUnlock()
	return a.config.SteamGridDBAPIKey
}
