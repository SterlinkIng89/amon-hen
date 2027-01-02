export namespace backend {
	
	export class APILog {
	    id: number;
	    ts: number;
	    operation: string;
	    resourceId: string;
	    resourceTitle: string;
	    success: boolean;
	    errorMsg: string;
	    quotaCost: number;
	    durationMs: number;
	
	    static createFrom(source: any = {}) {
	        return new APILog(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.ts = source["ts"];
	        this.operation = source["operation"];
	        this.resourceId = source["resourceId"];
	        this.resourceTitle = source["resourceTitle"];
	        this.success = source["success"];
	        this.errorMsg = source["errorMsg"];
	        this.quotaCost = source["quotaCost"];
	        this.durationMs = source["durationMs"];
	    }
	}
	export class AnalysisRow {
	    path: string;
	    revision: string;
	    state: string;
	    pauseCount: number;
	    pauseMs: number;
	    hasWaveform: boolean;
	    hasPauses: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AnalysisRow(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.revision = source["revision"];
	        this.state = source["state"];
	        this.pauseCount = source["pauseCount"];
	        this.pauseMs = source["pauseMs"];
	        this.hasWaveform = source["hasWaveform"];
	        this.hasPauses = source["hasPauses"];
	    }
	}
	export class AnalysisSettings {
	    waveform: boolean;
	    pauses: boolean;
	    paused: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AnalysisSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.waveform = source["waveform"];
	        this.pauses = source["pauses"];
	        this.paused = source["paused"];
	    }
	}
	export class AnalysisStatus {
	    settings: AnalysisSettings;
	    sequence: number;
	    state: string;
	    currentPath: string;
	    currentRevision?: string;
	    currentStage?: string;
	    message: string;
	    total: number;
	    completed: number;
	    failed: number;
	    percent: number;
	
	    static createFrom(source: any = {}) {
	        return new AnalysisStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.settings = this.convertValues(source["settings"], AnalysisSettings);
	        this.sequence = source["sequence"];
	        this.state = source["state"];
	        this.currentPath = source["currentPath"];
	        this.currentRevision = source["currentRevision"];
	        this.currentStage = source["currentStage"];
	        this.message = source["message"];
	        this.total = source["total"];
	        this.completed = source["completed"];
	        this.failed = source["failed"];
	        this.percent = source["percent"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ApplyMatchedExportsResult {
	    applied: string[];
	    failed: Record<string, string>;
	    skipped: string[];
	    cleanedUpPaths: string[];
	    stoppedOnQuota: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ApplyMatchedExportsResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.applied = source["applied"];
	        this.failed = source["failed"];
	        this.skipped = source["skipped"];
	        this.cleanedUpPaths = source["cleanedUpPaths"];
	        this.stoppedOnQuota = source["stoppedOnQuota"];
	    }
	}
	export class BackupRunResult {
	    copiedCount: number;
	    skippedCount: number;
	    failedCount: number;
	    errors: string[];
	
	    static createFrom(source: any = {}) {
	        return new BackupRunResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.copiedCount = source["copiedCount"];
	        this.skippedCount = source["skippedCount"];
	        this.failedCount = source["failedCount"];
	        this.errors = source["errors"];
	    }
	}
	export class BackupStatus {
	    backupFolder: string;
	    totalBackedUp: number;
	    totalBytes: number;
	    lastBackupAt: number;
	    enabledFolders: string[];
	
	    static createFrom(source: any = {}) {
	        return new BackupStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.backupFolder = source["backupFolder"];
	        this.totalBackedUp = source["totalBackedUp"];
	        this.totalBytes = source["totalBytes"];
	        this.lastBackupAt = source["lastBackupAt"];
	        this.enabledFolders = source["enabledFolders"];
	    }
	}
	export class PauseCandidate {
	    id: string;
	    reason: string;
	    startMs: number;
	    endMs: number;
	
	    static createFrom(source: any = {}) {
	        return new PauseCandidate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.reason = source["reason"];
	        this.startMs = source["startMs"];
	        this.endMs = source["endMs"];
	    }
	}
	export class CachedPauses {
	    hit: boolean;
	    items: PauseCandidate[];
	
	    static createFrom(source: any = {}) {
	        return new CachedPauses(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hit = source["hit"];
	        this.items = this.convertValues(source["items"], PauseCandidate);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CatalogAssignment {
	    videoId: string;
	    episode: number;
	
	    static createFrom(source: any = {}) {
	        return new CatalogAssignment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.episode = source["episode"];
	    }
	}
	export class CatalogApplyRequest {
	    playlistId: string;
	    tag: string;
	    kind: string;
	    updateLocal: boolean;
	    assignments: CatalogAssignment[];
	
	    static createFrom(source: any = {}) {
	        return new CatalogApplyRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.playlistId = source["playlistId"];
	        this.tag = source["tag"];
	        this.kind = source["kind"];
	        this.updateLocal = source["updateLocal"];
	        this.assignments = this.convertValues(source["assignments"], CatalogAssignment);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class CatalogPlaylistSummary {
	    playlistId: string;
	    title: string;
	    thumbnailUrl: string;
	    videoCount: number;
	    kind: string;
	    tag: string;
	    tagConfidence: string;
	    linked: boolean;
	    hasCustomTemplate: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CatalogPlaylistSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.playlistId = source["playlistId"];
	        this.title = source["title"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.videoCount = source["videoCount"];
	        this.kind = source["kind"];
	        this.tag = source["tag"];
	        this.tagConfidence = source["tagConfidence"];
	        this.linked = source["linked"];
	        this.hasCustomTemplate = source["hasCustomTemplate"];
	    }
	}
	export class CatalogTitleChange {
	    videoId: string;
	    oldTitle: string;
	    newTitle: string;
	    oldEpisode: number;
	    newEpisode: number;
	
	    static createFrom(source: any = {}) {
	        return new CatalogTitleChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.oldTitle = source["oldTitle"];
	        this.newTitle = source["newTitle"];
	        this.oldEpisode = source["oldEpisode"];
	        this.newEpisode = source["newEpisode"];
	    }
	}
	export class CatalogTitleUpdateResult {
	    updated: string[];
	    failed: Record<string, string>;
	    skipped: string[];
	
	    static createFrom(source: any = {}) {
	        return new CatalogTitleUpdateResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.updated = source["updated"];
	        this.failed = source["failed"];
	        this.skipped = source["skipped"];
	    }
	}
	export class CatalogVideoDraft {
	    videoId: string;
	    title: string;
	    description: string;
	    publishedAt: string;
	    thumbnailUrl: string;
	    duration?: string;
	    localFile?: string;
	    position: number;
	    existingEpisode: number;
	    episode: number;
	    source: string;
	    conflict: boolean;
	    thumbnailUpdatedAt: number;
	    thumbnailEpisode: number;
	    titleEpisode: number;
	    sortDate: string;
	    mismatch: boolean;
	    chronologyIssue: boolean;
	    localTitle?: string;
	    titleMismatch?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CatalogVideoDraft(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.publishedAt = source["publishedAt"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.duration = source["duration"];
	        this.localFile = source["localFile"];
	        this.position = source["position"];
	        this.existingEpisode = source["existingEpisode"];
	        this.episode = source["episode"];
	        this.source = source["source"];
	        this.conflict = source["conflict"];
	        this.thumbnailUpdatedAt = source["thumbnailUpdatedAt"];
	        this.thumbnailEpisode = source["thumbnailEpisode"];
	        this.titleEpisode = source["titleEpisode"];
	        this.sortDate = source["sortDate"];
	        this.mismatch = source["mismatch"];
	        this.chronologyIssue = source["chronologyIssue"];
	        this.localTitle = source["localTitle"];
	        this.titleMismatch = source["titleMismatch"];
	    }
	}
	export class HistoricalVideo {
	    title: string;
	    published: string;
	    duration: string;
	    gameTag: string;
	
	    static createFrom(source: any = {}) {
	        return new HistoricalVideo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.published = source["published"];
	        this.duration = source["duration"];
	        this.gameTag = source["gameTag"];
	    }
	}
	export class DailyCount {
	    date: string;
	    count: number;
	
	    static createFrom(source: any = {}) {
	        return new DailyCount(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.date = source["date"];
	        this.count = source["count"];
	    }
	}
	export class MonthlyCount {
	    month: string;
	    count: number;
	
	    static createFrom(source: any = {}) {
	        return new MonthlyCount(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.month = source["month"];
	        this.count = source["count"];
	    }
	}
	export class TopVideo {
	    id: string;
	    title: string;
	    thumbnailUrl: string;
	    viewCount: number;
	    likeCount: number;
	    duration: string;
	    privacy: string;
	
	    static createFrom(source: any = {}) {
	        return new TopVideo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.viewCount = source["viewCount"];
	        this.likeCount = source["likeCount"];
	        this.duration = source["duration"];
	        this.privacy = source["privacy"];
	    }
	}
	export class ChannelAnalytics {
	    totalVideos: number;
	    totalViews: number;
	    totalLikes: number;
	    totalPlaylists: number;
	    avgViewsPerVideo: number;
	    avgLikesPerVideo: number;
	    likeRatio: number;
	    publicCount: number;
	    unlistedCount: number;
	    privateCount: number;
	    topVideos: TopVideo[];
	    uploadTrend: MonthlyCount[];
	    dailyTrend: DailyCount[];
	    titleDailyTrend: DailyCount[];
	    allHistoricalVideos: HistoricalVideo[];
	
	    static createFrom(source: any = {}) {
	        return new ChannelAnalytics(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.totalVideos = source["totalVideos"];
	        this.totalViews = source["totalViews"];
	        this.totalLikes = source["totalLikes"];
	        this.totalPlaylists = source["totalPlaylists"];
	        this.avgViewsPerVideo = source["avgViewsPerVideo"];
	        this.avgLikesPerVideo = source["avgLikesPerVideo"];
	        this.likeRatio = source["likeRatio"];
	        this.publicCount = source["publicCount"];
	        this.unlistedCount = source["unlistedCount"];
	        this.privateCount = source["privateCount"];
	        this.topVideos = this.convertValues(source["topVideos"], TopVideo);
	        this.uploadTrend = this.convertValues(source["uploadTrend"], MonthlyCount);
	        this.dailyTrend = this.convertValues(source["dailyTrend"], DailyCount);
	        this.titleDailyTrend = this.convertValues(source["titleDailyTrend"], DailyCount);
	        this.allHistoricalVideos = this.convertValues(source["allHistoricalVideos"], HistoricalVideo);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GameArtworkConfig {
	    poster_url?: string;
	    hero_url?: string;
	    logo_url?: string;
	    grid_url?: string;
	
	    static createFrom(source: any = {}) {
	        return new GameArtworkConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.poster_url = source["poster_url"];
	        this.hero_url = source["hero_url"];
	        this.logo_url = source["logo_url"];
	        this.grid_url = source["grid_url"];
	    }
	}
	export class ThumbnailVariant {
	    id: string;
	    name: string;
	    config: TagThumbnailConfig;
	    created_at: string;
	    updated_at: string;
	
	    static createFrom(source: any = {}) {
	        return new ThumbnailVariant(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.config = this.convertValues(source["config"], TagThumbnailConfig);
	        this.created_at = source["created_at"];
	        this.updated_at = source["updated_at"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TitleLayer {
	    enabled: boolean;
	    text_override?: string;
	    color?: string;
	    x: number;
	    y: number;
	    scale: number;
	
	    static createFrom(source: any = {}) {
	        return new TitleLayer(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.text_override = source["text_override"];
	        this.color = source["color"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.scale = source["scale"];
	    }
	}
	export class LogoLayer {
	    enabled: boolean;
	    x: number;
	    y: number;
	    scale: number;
	
	    static createFrom(source: any = {}) {
	        return new LogoLayer(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.scale = source["scale"];
	    }
	}
	export class ElementLayout {
	    x: number;
	    y: number;
	    scale: number;
	
	    static createFrom(source: any = {}) {
	        return new ElementLayout(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.x = source["x"];
	        this.y = source["y"];
	        this.scale = source["scale"];
	    }
	}
	export class ImageFraming {
	    offset_x: number;
	    offset_y: number;
	    zoom: number;
	
	    static createFrom(source: any = {}) {
	        return new ImageFraming(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.offset_x = source["offset_x"];
	        this.offset_y = source["offset_y"];
	        this.zoom = source["zoom"];
	    }
	}
	export class TagThumbnailConfig {
	    enabled: boolean;
	    source_type: string;
	    steam_asset_type?: string;
	    custom_image_path?: string;
	    logo_source_type?: string;
	    logo_image_path?: string;
	    episode_position: string;
	    episode_format: string;
	    font_color?: string;
	    font_family?: string;
	    image_framing?: ImageFraming;
	    episode_layout?: ElementLayout;
	    logo?: LogoLayer;
	    title?: TitleLayer;
	
	    static createFrom(source: any = {}) {
	        return new TagThumbnailConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.source_type = source["source_type"];
	        this.steam_asset_type = source["steam_asset_type"];
	        this.custom_image_path = source["custom_image_path"];
	        this.logo_source_type = source["logo_source_type"];
	        this.logo_image_path = source["logo_image_path"];
	        this.episode_position = source["episode_position"];
	        this.episode_format = source["episode_format"];
	        this.font_color = source["font_color"];
	        this.font_family = source["font_family"];
	        this.image_framing = this.convertValues(source["image_framing"], ImageFraming);
	        this.episode_layout = this.convertValues(source["episode_layout"], ElementLayout);
	        this.logo = this.convertValues(source["logo"], LogoLayer);
	        this.title = this.convertValues(source["title"], TitleLayer);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TagPlaylistConfig {
	    vod_playlist_id: string;
	    clip_playlist_id: string;
	    thumbnail_config?: TagThumbnailConfig;
	    thumbnail_variants?: ThumbnailVariant[];
	    active_thumbnail_variant_id?: string;
	    artwork?: GameArtworkConfig;
	
	    static createFrom(source: any = {}) {
	        return new TagPlaylistConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.vod_playlist_id = source["vod_playlist_id"];
	        this.clip_playlist_id = source["clip_playlist_id"];
	        this.thumbnail_config = this.convertValues(source["thumbnail_config"], TagThumbnailConfig);
	        this.thumbnail_variants = this.convertValues(source["thumbnail_variants"], ThumbnailVariant);
	        this.active_thumbnail_variant_id = source["active_thumbnail_variant_id"];
	        this.artwork = this.convertValues(source["artwork"], GameArtworkConfig);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GameProfile {
	    type: string;
	    titleTemplate: string;
	    modes: string[];
	
	    static createFrom(source: any = {}) {
	        return new GameProfile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.type = source["type"];
	        this.titleTemplate = source["titleTemplate"];
	        this.modes = source["modes"];
	    }
	}
	export class FolderConfig {
	    recursive: boolean;
	    max_duration_secs: number;
	    auto_backup?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new FolderConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.recursive = source["recursive"];
	        this.max_duration_secs = source["max_duration_secs"];
	        this.auto_backup = source["auto_backup"];
	    }
	}
	export class VideoMeta {
	    game: string;
	    youtubeTitle: string;
	    description: string;
	    privacy: string;
	    privacy_override?: boolean;
	    youtubeId?: string;
	    playlistId?: string;
	    playlistTitle?: string;
	    episode: number;
	    durationSecs?: number;
	    event?: string;
	    gameMode?: string;
	    customVars?: Record<string, string>;
	    contentType?: string;
	
	    static createFrom(source: any = {}) {
	        return new VideoMeta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.game = source["game"];
	        this.youtubeTitle = source["youtubeTitle"];
	        this.description = source["description"];
	        this.privacy = source["privacy"];
	        this.privacy_override = source["privacy_override"];
	        this.youtubeId = source["youtubeId"];
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.durationSecs = source["durationSecs"];
	        this.event = source["event"];
	        this.gameMode = source["gameMode"];
	        this.customVars = source["customVars"];
	        this.contentType = source["contentType"];
	    }
	}
	export class Config {
	    folders: string[];
	    youtube_client_id: string;
	    youtube_client_secret: string;
	    youtube_token_json?: string;
	    video_games: Record<string, string>;
	    video_metadata: Record<string, VideoMeta>;
	    folder_settings: Record<string, FolderConfig>;
	    game_profiles: Record<string, GameProfile>;
	    tag_playlists: Record<string, string>;
	    tag_playlist_configs?: Record<string, TagPlaylistConfig>;
	    watch_folder_enabled: boolean;
	    recent_field_values?: Record<string, Array<string>>;
	    title_separator?: string;
	    steam_api_key?: string;
	    steamgriddb_api_key?: string;
	    steam_id?: string;
	    export_folder?: string;
	    backup_folder?: string;
	    default_video_description?: string;
	    legacy_dev_thumbnail_import_done?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Config(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.folders = source["folders"];
	        this.youtube_client_id = source["youtube_client_id"];
	        this.youtube_client_secret = source["youtube_client_secret"];
	        this.youtube_token_json = source["youtube_token_json"];
	        this.video_games = source["video_games"];
	        this.video_metadata = this.convertValues(source["video_metadata"], VideoMeta, true);
	        this.folder_settings = this.convertValues(source["folder_settings"], FolderConfig, true);
	        this.game_profiles = this.convertValues(source["game_profiles"], GameProfile, true);
	        this.tag_playlists = source["tag_playlists"];
	        this.tag_playlist_configs = this.convertValues(source["tag_playlist_configs"], TagPlaylistConfig, true);
	        this.watch_folder_enabled = source["watch_folder_enabled"];
	        this.recent_field_values = source["recent_field_values"];
	        this.title_separator = source["title_separator"];
	        this.steam_api_key = source["steam_api_key"];
	        this.steamgriddb_api_key = source["steamgriddb_api_key"];
	        this.steam_id = source["steam_id"];
	        this.export_folder = source["export_folder"];
	        this.backup_folder = source["backup_folder"];
	        this.default_video_description = source["default_video_description"];
	        this.legacy_dev_thumbnail_import_done = source["legacy_dev_thumbnail_import_done"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class EditRange {
	    startMs: number;
	    endMs: number;
	
	    static createFrom(source: any = {}) {
	        return new EditRange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.startMs = source["startMs"];
	        this.endMs = source["endMs"];
	    }
	}
	export class EditRequest {
	    path: string;
	    revision: string;
	    mode: string;
	    removed: EditRange[];
	
	    static createFrom(source: any = {}) {
	        return new EditRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.revision = source["revision"];
	        this.mode = source["mode"];
	        this.removed = this.convertValues(source["removed"], EditRange);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class EditResult {
	    path: string;
	    revision: string;
	    durationMs: number;
	    size: number;
	    hasOriginal: boolean;
	
	    static createFrom(source: any = {}) {
	        return new EditResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.revision = source["revision"];
	        this.durationMs = source["durationMs"];
	        this.size = source["size"];
	        this.hasOriginal = source["hasOriginal"];
	    }
	}
	export class AnalysisQueueItem {
	    path: string;
	    revision: string;
	    state: string;
	    stage?: string;
	    percent: number;
	    etaSeconds?: number;
	    manual: boolean;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new AnalysisQueueItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.revision = source["revision"];
	        this.state = source["state"];
	        this.stage = source["stage"];
	        this.percent = source["percent"];
	        this.etaSeconds = source["etaSeconds"];
	        this.manual = source["manual"];
	        this.error = source["error"];
	    }
	}
	export class EditQueueItem {
	    jobId: string;
	    path: string;
	    fileName: string;
	    revision: string;
	    mode: string;
	    status: string;
	    stage: string;
	    percent: number;
	    etaSeconds?: number;
	    cancellable: boolean;
	    error?: string;
	    preciseRequired?: boolean;
	    result?: EditResult;
	    enqueuedAt: number;
	    finishedAt?: number;
	
	    static createFrom(source: any = {}) {
	        return new EditQueueItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jobId = source["jobId"];
	        this.path = source["path"];
	        this.fileName = source["fileName"];
	        this.revision = source["revision"];
	        this.mode = source["mode"];
	        this.status = source["status"];
	        this.stage = source["stage"];
	        this.percent = source["percent"];
	        this.etaSeconds = source["etaSeconds"];
	        this.cancellable = source["cancellable"];
	        this.error = source["error"];
	        this.preciseRequired = source["preciseRequired"];
	        this.result = source["result"] ? EditResult.createFrom(source["result"]) : undefined;
	        this.enqueuedAt = source["enqueuedAt"];
	        this.finishedAt = source["finishedAt"];
	    }
	}
	export class EditSource {
	    path: string;
	    revision: string;
	    durationMs: number;
	    size: number;
	    audioTracks: number;
	    hasOriginal: boolean;
	
	    static createFrom(source: any = {}) {
	        return new EditSource(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.revision = source["revision"];
	        this.durationMs = source["durationMs"];
	        this.size = source["size"];
	        this.audioTracks = source["audioTracks"];
	        this.hasOriginal = source["hasOriginal"];
	    }
	}
	export class EditWaveform {
	    bucketMs: number;
	    peaks: number[];
	    noAudio: boolean;
	
	    static createFrom(source: any = {}) {
	        return new EditWaveform(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.bucketMs = source["bucketMs"];
	        this.peaks = source["peaks"];
	        this.noAudio = source["noAudio"];
	    }
	}
	
	export class EnrichedSteamGameItem {
	    appid: number;
	    name: string;
	    playtimeHours: number;
	    playtimeForever: number;
	    playtime2Weeks: number;
	    rtime_last_played: number;
	    headerUrl: string;
	    posterUrl: string;
	    achievementsPct: number;
	    developers: string;
	    publishers: string;
	    genres: string;
	    isUtility: boolean;
	    ytVideosCount: number;
	    ytRecordedHours: number;
	    backlogStatus?: string;
	    backlogRank?: number;
	    backlogNotes?: string;
	    personalTier?: string;
	    personalScore?: number;
	    personalNotes?: string;
	
	    static createFrom(source: any = {}) {
	        return new EnrichedSteamGameItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appid = source["appid"];
	        this.name = source["name"];
	        this.playtimeHours = source["playtimeHours"];
	        this.playtimeForever = source["playtimeForever"];
	        this.playtime2Weeks = source["playtime2Weeks"];
	        this.rtime_last_played = source["rtime_last_played"];
	        this.headerUrl = source["headerUrl"];
	        this.posterUrl = source["posterUrl"];
	        this.achievementsPct = source["achievementsPct"];
	        this.developers = source["developers"];
	        this.publishers = source["publishers"];
	        this.genres = source["genres"];
	        this.isUtility = source["isUtility"];
	        this.ytVideosCount = source["ytVideosCount"];
	        this.ytRecordedHours = source["ytRecordedHours"];
	        this.backlogStatus = source["backlogStatus"];
	        this.backlogRank = source["backlogRank"];
	        this.backlogNotes = source["backlogNotes"];
	        this.personalTier = source["personalTier"];
	        this.personalScore = source["personalScore"];
	        this.personalNotes = source["personalNotes"];
	    }
	}
	export class ExportItem {
	    sourcePath: string;
	    targetTitle: string;
	    description: string;
	    game: string;
	    playlistId: string;
	    playlistTitle: string;
	    episode: number;
	    contentType: string;
	    privacy: string;
	    tags: string[];
	
	    static createFrom(source: any = {}) {
	        return new ExportItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourcePath = source["sourcePath"];
	        this.targetTitle = source["targetTitle"];
	        this.description = source["description"];
	        this.game = source["game"];
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.contentType = source["contentType"];
	        this.privacy = source["privacy"];
	        this.tags = source["tags"];
	    }
	}
	export class ExportResult {
	    successCount: number;
	    failedCount: number;
	    exportedPaths: string[];
	    exportIds: string[];
	    errors: string[];
	
	    static createFrom(source: any = {}) {
	        return new ExportResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.successCount = source["successCount"];
	        this.failedCount = source["failedCount"];
	        this.exportedPaths = source["exportedPaths"];
	        this.exportIds = source["exportIds"];
	        this.errors = source["errors"];
	    }
	}
	export class ExportedVideoRecord {
	    exportId: string;
	    sourcePath: string;
	    exportedPath: string;
	    targetTitle: string;
	    description: string;
	    privacy: string;
	    gameTag: string;
	    playlistId: string;
	    playlistTitle: string;
	    episode: number;
	    contentType: string;
	    tags: string;
	    status: string;
	    youtubeId: string;
	    errorMsg: string;
	    exportedAt: number;
	    appliedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new ExportedVideoRecord(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.exportId = source["exportId"];
	        this.sourcePath = source["sourcePath"];
	        this.exportedPath = source["exportedPath"];
	        this.targetTitle = source["targetTitle"];
	        this.description = source["description"];
	        this.privacy = source["privacy"];
	        this.gameTag = source["gameTag"];
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.contentType = source["contentType"];
	        this.tags = source["tags"];
	        this.status = source["status"];
	        this.youtubeId = source["youtubeId"];
	        this.errorMsg = source["errorMsg"];
	        this.exportedAt = source["exportedAt"];
	        this.appliedAt = source["appliedAt"];
	    }
	}
	
	
	
	
	
	
	export class MatchedExportItem {
	    exportId: string;
	    sourcePath: string;
	    exportedPath: string;
	    targetTitle: string;
	    description: string;
	    privacy: string;
	    gameTag: string;
	    playlistId: string;
	    playlistTitle: string;
	    episode: number;
	    contentType: string;
	    tags: string;
	    status: string;
	    youtubeId: string;
	    errorMsg: string;
	    exportedAt: number;
	    appliedAt: number;
	    youtubeTitle: string;
	    youtubePrivacy: string;
	    thumbnailUrl: string;
	    alreadyInPlaylist: boolean;
	    estimatedQuota: number;
	
	    static createFrom(source: any = {}) {
	        return new MatchedExportItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.exportId = source["exportId"];
	        this.sourcePath = source["sourcePath"];
	        this.exportedPath = source["exportedPath"];
	        this.targetTitle = source["targetTitle"];
	        this.description = source["description"];
	        this.privacy = source["privacy"];
	        this.gameTag = source["gameTag"];
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.contentType = source["contentType"];
	        this.tags = source["tags"];
	        this.status = source["status"];
	        this.youtubeId = source["youtubeId"];
	        this.errorMsg = source["errorMsg"];
	        this.exportedAt = source["exportedAt"];
	        this.appliedAt = source["appliedAt"];
	        this.youtubeTitle = source["youtubeTitle"];
	        this.youtubePrivacy = source["youtubePrivacy"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.alreadyInPlaylist = source["alreadyInPlaylist"];
	        this.estimatedQuota = source["estimatedQuota"];
	    }
	}
	
	
	export class PlaylistCatalogDraft {
	    playlistId: string;
	    title: string;
	    thumbnailUrl: string;
	    videoCount: number;
	    kind: string;
	    tag: string;
	    tagConfidence: string;
	    linked: boolean;
	    hasCustomTemplate: boolean;
	    steamAppId: string;
	    needsSync: boolean;
	    thumbnailConfig?: TagThumbnailConfig;
	    videos: CatalogVideoDraft[];
	
	    static createFrom(source: any = {}) {
	        return new PlaylistCatalogDraft(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.playlistId = source["playlistId"];
	        this.title = source["title"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.videoCount = source["videoCount"];
	        this.kind = source["kind"];
	        this.tag = source["tag"];
	        this.tagConfidence = source["tagConfidence"];
	        this.linked = source["linked"];
	        this.hasCustomTemplate = source["hasCustomTemplate"];
	        this.steamAppId = source["steamAppId"];
	        this.needsSync = source["needsSync"];
	        this.thumbnailConfig = this.convertValues(source["thumbnailConfig"], TagThumbnailConfig);
	        this.videos = this.convertValues(source["videos"], CatalogVideoDraft);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class QuotaStatus {
	    used: number;
	    limit: number;
	    remaining: number;
	    resetsAt: number;
	
	    static createFrom(source: any = {}) {
	        return new QuotaStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.used = source["used"];
	        this.limit = source["limit"];
	        this.remaining = source["remaining"];
	        this.resetsAt = source["resetsAt"];
	    }
	}
	export class SGDBAsset {
	    id: number;
	    url: string;
	    thumbUrl: string;
	    width: number;
	    height: number;
	    style: string;
	    mime: string;
	    author: string;
	    score: number;
	    nsfw: boolean;
	    humor: boolean;
	    epilepsy: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SGDBAsset(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.url = source["url"];
	        this.thumbUrl = source["thumbUrl"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.style = source["style"];
	        this.mime = source["mime"];
	        this.author = source["author"];
	        this.score = source["score"];
	        this.nsfw = source["nsfw"];
	        this.humor = source["humor"];
	        this.epilepsy = source["epilepsy"];
	    }
	}
	export class SGDBAssetPage {
	    assets: SGDBAsset[];
	    page: number;
	    hasMore: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SGDBAssetPage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.assets = this.convertValues(source["assets"], SGDBAsset);
	        this.page = source["page"];
	        this.hasMore = source["hasMore"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SGDBListFilter {
	    nsfw: boolean;
	    humor: boolean;
	    page: number;
	
	    static createFrom(source: any = {}) {
	        return new SGDBListFilter(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.nsfw = source["nsfw"];
	        this.humor = source["humor"];
	        this.page = source["page"];
	    }
	}
	export class SteamDevPubStats {
	    name: string;
	    totalHours: number;
	    gamesCount: number;
	    playedCount: number;
	    avgHours: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamDevPubStats(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.totalHours = source["totalHours"];
	        this.gamesCount = source["gamesCount"];
	        this.playedCount = source["playedCount"];
	        this.avgHours = source["avgHours"];
	    }
	}
	export class SteamFamilyMember {
	    steamId: string;
	    alias: string;
	    syncStatus: string;
	    lastSuccessAt: number;
	    lastError: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamFamilyMember(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.steamId = source["steamId"];
	        this.alias = source["alias"];
	        this.syncStatus = source["syncStatus"];
	        this.lastSuccessAt = source["lastSuccessAt"];
	        this.lastError = source["lastError"];
	    }
	}
	export class SteamFamilyOwner {
	    steamId: string;
	    alias: string;
	    stale: boolean;
	    isSelf: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SteamFamilyOwner(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.steamId = source["steamId"];
	        this.alias = source["alias"];
	        this.stale = source["stale"];
	        this.isSelf = source["isSelf"];
	    }
	}
	export class SteamGameAssets {
	    title?: string;
	    heroUrl: string;
	    posterUrl: string;
	    headerUrl: string;
	    logoUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamGameAssets(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.heroUrl = source["heroUrl"];
	        this.posterUrl = source["posterUrl"];
	        this.headerUrl = source["headerUrl"];
	        this.logoUrl = source["logoUrl"];
	    }
	}
	export class SteamGameItem {
	    appid: number;
	    name: string;
	    playtimeHours: number;
	    playtimeForever: number;
	    playtime2Weeks: number;
	    headerUrl: string;
	    achievementsPct: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamGameItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appid = source["appid"];
	        this.name = source["name"];
	        this.playtimeHours = source["playtimeHours"];
	        this.playtimeForever = source["playtimeForever"];
	        this.playtime2Weeks = source["playtime2Weeks"];
	        this.headerUrl = source["headerUrl"];
	        this.achievementsPct = source["achievementsPct"];
	    }
	}
	export class SteamGameRecording {
	    source: string;
	    title: string;
	    ref: string;
	    recordedAt: string;
	    durationSeconds: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamGameRecording(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.source = source["source"];
	        this.title = source["title"];
	        this.ref = source["ref"];
	        this.recordedAt = source["recordedAt"];
	        this.durationSeconds = source["durationSeconds"];
	    }
	}
	export class SteamLibraryPulse {
	    totalGames: number;
	    totalHours: number;
	    unplayedGames: number;
	    triedGames: number;
	    playedGames: number;
	    obsessionGames: number;
	    top10SharePct: number;
	    totalAchievements: number;
	    unlockedAchievements: number;
	    perfectGamesCount: number;
	    almostThereCount: number;
	    recordedGamesCount: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamLibraryPulse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.totalGames = source["totalGames"];
	        this.totalHours = source["totalHours"];
	        this.unplayedGames = source["unplayedGames"];
	        this.triedGames = source["triedGames"];
	        this.playedGames = source["playedGames"];
	        this.obsessionGames = source["obsessionGames"];
	        this.top10SharePct = source["top10SharePct"];
	        this.totalAchievements = source["totalAchievements"];
	        this.unlockedAchievements = source["unlockedAchievements"];
	        this.perfectGamesCount = source["perfectGamesCount"];
	        this.almostThereCount = source["almostThereCount"];
	        this.recordedGamesCount = source["recordedGamesCount"];
	    }
	}
	export class SteamOverallStats {
	    totalGames: number;
	    totalHours: number;
	    totalAchievements: number;
	    unlockedAchievements: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamOverallStats(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.totalGames = source["totalGames"];
	        this.totalHours = source["totalHours"];
	        this.totalAchievements = source["totalAchievements"];
	        this.unlockedAchievements = source["unlockedAchievements"];
	    }
	}
	export class SteamOwnCatalogState {
	    steamId: string;
	    syncStatus: string;
	    lastSuccessAt: number;
	    lastError: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamOwnCatalogState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.steamId = source["steamId"];
	        this.syncStatus = source["syncStatus"];
	        this.lastSuccessAt = source["lastSuccessAt"];
	        this.lastError = source["lastError"];
	    }
	}
	export class SteamPlayNote {
	    id: number;
	    appid: number;
	    createdAt: number;
	    body: string;
	    videoRef: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamPlayNote(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.appid = source["appid"];
	        this.createdAt = source["createdAt"];
	        this.body = source["body"];
	        this.videoRef = source["videoRef"];
	    }
	}
	export class SteamPlaySignal {
	    appid: number;
	    name: string;
	    playtime2WeeksMinutes: number;
	    lastYoutubeVideoAt: string;
	    lastLocalRecordingAt: string;
	    lastActivityAt: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamPlaySignal(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appid = source["appid"];
	        this.name = source["name"];
	        this.playtime2WeeksMinutes = source["playtime2WeeksMinutes"];
	        this.lastYoutubeVideoAt = source["lastYoutubeVideoAt"];
	        this.lastLocalRecordingAt = source["lastLocalRecordingAt"];
	        this.lastActivityAt = source["lastActivityAt"];
	    }
	}
	export class SteamRankCopyResult {
	    copied: number;
	    skipped: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamRankCopyResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.copied = source["copied"];
	        this.skipped = source["skipped"];
	    }
	}
	export class SteamSearchResult {
	    appId: string;
	    name: string;
	    headerUrl?: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamSearchResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appId = source["appId"];
	        this.name = source["name"];
	        this.headerUrl = source["headerUrl"];
	    }
	}
	export class SteamTagStats {
	    tag: string;
	    category: string;
	    totalHours: number;
	    gamesCount: number;
	    avgHours: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamTagStats(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tag = source["tag"];
	        this.category = source["category"];
	        this.totalHours = source["totalHours"];
	        this.gamesCount = source["gamesCount"];
	        this.avgHours = source["avgHours"];
	    }
	}
	export class SteamTierCatalogItem {
	    game: EnrichedSteamGameItem;
	    owners: SteamFamilyOwner[];
	    personalPlaytimeKnown: boolean;
	    manuallyAdded: boolean;
	    archived: boolean;
	    ownedByMe?: boolean;
	    detectedCopyCount: number;
	    ownershipCoverage: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamTierCatalogItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.game = this.convertValues(source["game"], EnrichedSteamGameItem);
	        this.owners = this.convertValues(source["owners"], SteamFamilyOwner);
	        this.personalPlaytimeKnown = source["personalPlaytimeKnown"];
	        this.manuallyAdded = source["manuallyAdded"];
	        this.archived = source["archived"];
	        this.ownedByMe = source["ownedByMe"];
	        this.detectedCopyCount = source["detectedCopyCount"];
	        this.ownershipCoverage = source["ownershipCoverage"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SteamTierPosition {
	    appid: number;
	    rankOrder: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamTierPosition(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appid = source["appid"];
	        this.rankOrder = source["rankOrder"];
	    }
	}
	export class SteamYearGame {
	    year: number;
	    appid: number;
	    status: string;
	    notes: string;
	    tier?: string;
	    score?: number;
	    rankOrder: number;
	
	    static createFrom(source: any = {}) {
	        return new SteamYearGame(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.year = source["year"];
	        this.appid = source["appid"];
	        this.status = source["status"];
	        this.notes = source["notes"];
	        this.tier = source["tier"];
	        this.score = source["score"];
	        this.rankOrder = source["rankOrder"];
	    }
	}
	export class SteamYearPlayedGame {
	    appid: number;
	    name: string;
	    playedSeconds: number;
	    lastPlayedAt: string;
	    tier: string;
	    notes: string;
	    source: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamYearPlayedGame(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appid = source["appid"];
	        this.name = source["name"];
	        this.playedSeconds = source["playedSeconds"];
	        this.lastPlayedAt = source["lastPlayedAt"];
	        this.tier = source["tier"];
	        this.notes = source["notes"];
	        this.source = source["source"];
	    }
	}
	export class SteamYearSuggestion {
	    sourceKey: string;
	    videoId: string;
	    tag: string;
	    tagOrigin: string;
	    appid?: number;
	    gameName: string;
	    title: string;
	    publishedAt: string;
	    suggestedYear?: number;
	    evidenceDate: string;
	    dateBasis: string;
	    reviewReasons: string[];
	    fingerprint: string;
	
	    static createFrom(source: any = {}) {
	        return new SteamYearSuggestion(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sourceKey = source["sourceKey"];
	        this.videoId = source["videoId"];
	        this.tag = source["tag"];
	        this.tagOrigin = source["tagOrigin"];
	        this.appid = source["appid"];
	        this.gameName = source["gameName"];
	        this.title = source["title"];
	        this.publishedAt = source["publishedAt"];
	        this.suggestedYear = source["suggestedYear"];
	        this.evidenceDate = source["evidenceDate"];
	        this.dateBasis = source["dateBasis"];
	        this.reviewReasons = source["reviewReasons"];
	        this.fingerprint = source["fingerprint"];
	    }
	}
	
	
	
	
	export class TitleNormalizationDraft {
	    videoId: string;
	    playlistId: string;
	    gameTag: string;
	    profileType: string;
	    event: string;
	    gameMode: string;
	    dateOverride: string;
	    episode: number;
	    customVars: Record<string, string>;
	    proposedTitle: string;
	    status: string;
	    updatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new TitleNormalizationDraft(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoId = source["videoId"];
	        this.playlistId = source["playlistId"];
	        this.gameTag = source["gameTag"];
	        this.profileType = source["profileType"];
	        this.event = source["event"];
	        this.gameMode = source["gameMode"];
	        this.dateOverride = source["dateOverride"];
	        this.episode = source["episode"];
	        this.customVars = source["customVars"];
	        this.proposedTitle = source["proposedTitle"];
	        this.status = source["status"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	
	export class UploadSession {
	    videoPath: string;
	    uploadUrl: string;
	    totalBytes: number;
	    bytesUploaded: number;
	    fileMtime: number;
	    title: string;
	    description: string;
	    privacy: string;
	    playlistId: string;
	    gameTag: string;
	    episode: number;
	    thumbnailPath: string;
	    status: string;
	    updatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new UploadSession(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.videoPath = source["videoPath"];
	        this.uploadUrl = source["uploadUrl"];
	        this.totalBytes = source["totalBytes"];
	        this.bytesUploaded = source["bytesUploaded"];
	        this.fileMtime = source["fileMtime"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.privacy = source["privacy"];
	        this.playlistId = source["playlistId"];
	        this.gameTag = source["gameTag"];
	        this.episode = source["episode"];
	        this.thumbnailPath = source["thumbnailPath"];
	        this.status = source["status"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class VideoFile {
	    name: string;
	    path: string;
	    size: number;
	    modTime: number;
	    folder: string;
	    game: string;
	    youtubeTitle: string;
	    remoteYouTubeTitle?: string;
	    description: string;
	    privacy: string;
	    youtubeId?: string;
	    playlistId?: string;
	    playlistTitle?: string;
	    episode: number;
	    durationSecs?: number;
	    event?: string;
	    gameMode?: string;
	    customVars?: Record<string, string>;
	    contentType?: string;
	
	    static createFrom(source: any = {}) {
	        return new VideoFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.size = source["size"];
	        this.modTime = source["modTime"];
	        this.folder = source["folder"];
	        this.game = source["game"];
	        this.youtubeTitle = source["youtubeTitle"];
	        this.remoteYouTubeTitle = source["remoteYouTubeTitle"];
	        this.description = source["description"];
	        this.privacy = source["privacy"];
	        this.youtubeId = source["youtubeId"];
	        this.playlistId = source["playlistId"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.durationSecs = source["durationSecs"];
	        this.event = source["event"];
	        this.gameMode = source["gameMode"];
	        this.customVars = source["customVars"];
	        this.contentType = source["contentType"];
	    }
	}
	
	export class YTPlaylist {
	    id: string;
	    title: string;
	    description: string;
	    videoCount: number;
	    thumbnailUrl: string;
	    publishedAt: string;
	    privacy: string;
	    duplicateCount: number;
	
	    static createFrom(source: any = {}) {
	        return new YTPlaylist(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.videoCount = source["videoCount"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.publishedAt = source["publishedAt"];
	        this.privacy = source["privacy"];
	        this.duplicateCount = source["duplicateCount"];
	    }
	}
	export class YTVideo {
	    id: string;
	    title: string;
	    description: string;
	    publishedAt: string;
	    thumbnailUrl: string;
	    viewCount: number;
	    likeCount: number;
	    duration: string;
	    privacy: string;
	    localFile?: string;
	    playlistTitle?: string;
	    episode?: number;
	    gameTag?: string;
	    monetizationStatus?: string;
	    rejectionReason?: string;
	    statusIssues?: string[];
	
	    static createFrom(source: any = {}) {
	        return new YTVideo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.publishedAt = source["publishedAt"];
	        this.thumbnailUrl = source["thumbnailUrl"];
	        this.viewCount = source["viewCount"];
	        this.likeCount = source["likeCount"];
	        this.duration = source["duration"];
	        this.privacy = source["privacy"];
	        this.localFile = source["localFile"];
	        this.playlistTitle = source["playlistTitle"];
	        this.episode = source["episode"];
	        this.gameTag = source["gameTag"];
	        this.monetizationStatus = source["monetizationStatus"];
	        this.rejectionReason = source["rejectionReason"];
	        this.statusIssues = source["statusIssues"];
	    }
	}
	export class YouTubeChannel {
	    id: string;
	    title: string;
	    thumbnail: string;
	
	    static createFrom(source: any = {}) {
	        return new YouTubeChannel(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.thumbnail = source["thumbnail"];
	    }
	}

}

export namespace sql {
	
	export class DB {
	
	
	    static createFrom(source: any = {}) {
	        return new DB(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	
	    }
	}

}

