package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var ErrSteamLibraryUnavailable = errors.New("steam library is private or unavailable")

type rawSteamOwnedGamesEnvelope struct {
	Response *struct {
		GameCount *int `json:"game_count"`
		Games     []struct {
			AppID           int    `json:"appid"`
			Name            string `json:"name"`
			PlaytimeForever int    `json:"playtime_forever"`
			Playtime2Weeks  int    `json:"playtime_2weeks"`
			ImgIconURL      string `json:"img_icon_url"`
		} `json:"games"`
	} `json:"response"`
}

func fetchSteamOwnedLibrary(
	ctx context.Context,
	client *http.Client,
	apiKey string,
	steamID string,
	includePlayedFreeGames bool,
) (SteamOwnedGamesResponse, error) {
	if strings.TrimSpace(apiKey) == "" || strings.TrimSpace(steamID) == "" {
		return SteamOwnedGamesResponse{}, fmt.Errorf("steam API key and Steam ID are required")
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	params := url.Values{}
	params.Set("key", apiKey)
	params.Set("steamid", steamID)
	params.Set("format", "json")
	params.Set("include_appinfo", "1")
	if includePlayedFreeGames {
		params.Set("include_played_free_games", "1")
	} else {
		params.Set("include_played_free_games", "0")
	}

	endpoint := "https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?" + params.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return SteamOwnedGamesResponse{}, fmt.Errorf("failed to build steam library request")
	}

	resp, err := client.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return SteamOwnedGamesResponse{}, fmt.Errorf("steam library request failed (%s): %w", urlErr.Op, urlErr.Err)
		}
		return SteamOwnedGamesResponse{}, fmt.Errorf("steam library request failed: %w", err)
	}
	defer resp.Body.Close()

	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return SteamOwnedGamesResponse{}, fmt.Errorf("%w: HTTP %d", ErrSteamLibraryUnavailable, resp.StatusCode)
	case resp.StatusCode == http.StatusTooManyRequests:
		return SteamOwnedGamesResponse{}, fmt.Errorf("steam library rate limited (HTTP 429)")
	case resp.StatusCode >= 500:
		return SteamOwnedGamesResponse{}, fmt.Errorf("steam library server error (HTTP %d)", resp.StatusCode)
	case resp.StatusCode != http.StatusOK:
		return SteamOwnedGamesResponse{}, fmt.Errorf("unexpected steam library status (HTTP %d)", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 32*1024*1024))
	if err != nil {
		return SteamOwnedGamesResponse{}, fmt.Errorf("failed to read steam library response: %w", err)
	}

	var raw rawSteamOwnedGamesEnvelope
	if err := json.Unmarshal(body, &raw); err != nil {
		return SteamOwnedGamesResponse{}, fmt.Errorf("malformed steam library JSON: %w", err)
	}

	if raw.Response == nil || raw.Response.GameCount == nil {
		return SteamOwnedGamesResponse{}, fmt.Errorf("%w: missing game_count in response", ErrSteamLibraryUnavailable)
	}

	count := *raw.Response.GameCount
	if count < 0 {
		return SteamOwnedGamesResponse{}, fmt.Errorf("invalid negative game_count: %d", count)
	}

	if len(raw.Response.Games) != count {
		return SteamOwnedGamesResponse{}, fmt.Errorf("steam library count mismatch: game_count=%d but got %d games", count, len(raw.Response.Games))
	}

	seen := make(map[int]struct{}, len(raw.Response.Games))
	for _, g := range raw.Response.Games {
		if g.AppID <= 0 {
			return SteamOwnedGamesResponse{}, fmt.Errorf("invalid steam appid: %d", g.AppID)
		}
		if _, exists := seen[g.AppID]; exists {
			return SteamOwnedGamesResponse{}, fmt.Errorf("duplicate steam appid in response: %d", g.AppID)
		}
		seen[g.AppID] = struct{}{}
	}

	var out SteamOwnedGamesResponse
	out.Response.GameCount = count
	out.Response.Games = raw.Response.Games
	return out, nil
}
