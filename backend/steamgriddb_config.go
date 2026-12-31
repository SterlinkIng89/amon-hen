package backend

import "strings"

// SaveSteamGridDBAPIKey saves the user's SteamGridDB API key.
func (a *App) SaveSteamGridDBAPIKey(key string) error {
	a.configMu.Lock()
	a.config.SteamGridDBAPIKey = strings.TrimSpace(key)
	a.configMu.Unlock()
	return a.saveConfig()
}

// GetSteamGridDBAPIKey returns the current SteamGridDB API key.
func (a *App) GetSteamGridDBAPIKey() string {
	a.configMu.RLock()
	defer a.configMu.RUnlock()
	return a.config.SteamGridDBAPIKey
}
