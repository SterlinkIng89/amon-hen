package backend

type SteamFamilyMember struct {
	SteamID       string `json:"steamId"`
	Alias         string `json:"alias"`
	SyncStatus    string `json:"syncStatus"`
	LastSuccessAt int64  `json:"lastSuccessAt"`
	LastError     string `json:"lastError"`
}

type SteamFamilyOwner struct {
	SteamID string `json:"steamId"`
	Alias   string `json:"alias"`
	Stale   bool   `json:"stale"`
	IsSelf  bool   `json:"isSelf"`
}

type SteamTierCatalogItem struct {
	Game                  EnrichedSteamGameItem `json:"game"`
	Owners                []SteamFamilyOwner    `json:"owners"`
	PersonalPlaytimeKnown bool                  `json:"personalPlaytimeKnown"`
	ManuallyAdded         bool                  `json:"manuallyAdded"`
	Archived              bool                  `json:"archived"`
	OwnedByMe             *bool                 `json:"ownedByMe"`
	DetectedCopyCount     int                   `json:"detectedCopyCount"`
	OwnershipCoverage     string                `json:"ownershipCoverage"`
}

type SteamYearGame struct {
	Year      int     `json:"year"`
	AppID     int     `json:"appid"`
	Status    string  `json:"status"`
	Notes     string  `json:"notes"`
	Tier      *string `json:"tier"`
	Score     *int    `json:"score"`
	RankOrder int     `json:"rankOrder"`
}

type SteamYearPlayedGame struct {
	AppID         int    `json:"appid"`
	Name          string `json:"name"`
	PlayedSeconds int    `json:"playedSeconds"`
	LastPlayedAt  string `json:"lastPlayedAt"`
	Tier          string `json:"tier"`
	Notes         string `json:"notes"`
	Source        string `json:"source"`
}

type SteamTierPosition struct {
	AppID     int `json:"appid"`
	RankOrder int `json:"rankOrder"`
}

type SteamRankCopyResult struct {
	Copied  int `json:"copied"`
	Skipped int `json:"skipped"`
}
