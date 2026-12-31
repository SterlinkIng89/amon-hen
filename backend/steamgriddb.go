package backend

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type SGDBAssetKind string

const (
	SGDBAssetKindHeroes SGDBAssetKind = "heroes"
	SGDBAssetKindLogos  SGDBAssetKind = "logos"
	SGDBAssetKindGrids  SGDBAssetKind = "grids"
)

type SGDBListFilter struct {
	NSFW  bool `json:"nsfw"`
	Humor bool `json:"humor"`
	Page  int  `json:"page"`
}

type SGDBAsset struct {
	ID       int    `json:"id"`
	URL      string `json:"url"`
	ThumbURL string `json:"thumbUrl"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
	Style    string `json:"style"`
	Mime     string `json:"mime"`
	Author   string `json:"author"`
	Score    int    `json:"score"`
	NSFW     bool   `json:"nsfw"`
	Humor    bool   `json:"humor"`
	Epilepsy bool   `json:"epilepsy"`
}

type SGDBAssetPage struct {
	Assets  []SGDBAsset `json:"assets"`
	Page    int         `json:"page"`
	HasMore bool        `json:"hasMore"`
}

var (
	ErrSGDBNoKey   = errors.New("SteamGridDB API key is not configured")
	sgdbBaseURL    = "https://www.steamgriddb.com/api/v2"
	sgdbHTTPClient = &http.Client{Timeout: 10 * time.Second}
)

type sgdbListResponse struct {
	Success bool           `json:"success"`
	Page    int            `json:"page"`
	Total   int            `json:"total"`
	Limit   int            `json:"limit"`
	Errors  []string       `json:"errors"`
	Data    []sgdbRawAsset `json:"data"`
}

type sgdbRawAsset struct {
	ID       int    `json:"id"`
	Score    int    `json:"score"`
	Style    string `json:"style"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
	NSFW     bool   `json:"nsfw"`
	Humor    bool   `json:"humor"`
	Mime     string `json:"mime"`
	URL      string `json:"url"`
	Thumb    string `json:"thumb"`
	Epilepsy bool   `json:"epilepsy"`
	Author   struct {
		Name string `json:"name"`
	} `json:"author"`
}

// ListSteamGridDBAssets lists heroes, logos, or grids from SteamGridDB for a Steam app ID.
func (a *App) ListSteamGridDBAssets(appID string, kind SGDBAssetKind, filter SGDBListFilter) (SGDBAssetPage, error) {
	apiKey := strings.TrimSpace(a.GetSteamGridDBAPIKey())
	if apiKey == "" {
		return SGDBAssetPage{}, ErrSGDBNoKey
	}

	if !isValidSGDBKind(kind) {
		return SGDBAssetPage{}, fmt.Errorf("invalid SteamGridDB asset kind: %q", kind)
	}

	cleanAppID := strings.TrimSpace(appID)
	if !isNumericAppID(cleanAppID) {
		return SGDBAssetPage{}, fmt.Errorf("invalid Steam app ID: %q", appID)
	}

	page := filter.Page
	if page < 0 {
		page = 0
	}

	params := url.Values{}
	params.Set("nsfw", strconv.FormatBool(filter.NSFW))
	params.Set("humor", strconv.FormatBool(filter.Humor))
	params.Set("page", strconv.Itoa(page))

	base := strings.TrimRight(sgdbBaseURL, "/")
	endpoint := fmt.Sprintf("%s/%s/steam/%s?%s", base, kind, cleanAppID, params.Encode())

	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return SGDBAssetPage{}, fmt.Errorf("failed to build SteamGridDB request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)

	client := sgdbHTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}

	resp, err := client.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return SGDBAssetPage{}, fmt.Errorf("SteamGridDB request failed (%s): %w", urlErr.Op, urlErr.Err)
		}
		return SGDBAssetPage{}, fmt.Errorf("SteamGridDB request failed: %w", err)
	}
	defer resp.Body.Close()

	switch {
	case resp.StatusCode == http.StatusNotFound:
		return SGDBAssetPage{
			Assets:  []SGDBAsset{},
			Page:    page,
			HasMore: false,
		}, nil
	case resp.StatusCode == http.StatusUnauthorized:
		return SGDBAssetPage{}, fmt.Errorf("SteamGridDB API key is invalid or unauthorized (HTTP 401)")
	case resp.StatusCode == http.StatusTooManyRequests:
		return SGDBAssetPage{}, fmt.Errorf("SteamGridDB rate limit exceeded (HTTP 429)")
	case resp.StatusCode >= 500:
		return SGDBAssetPage{}, fmt.Errorf("SteamGridDB server error (HTTP %d)", resp.StatusCode)
	case resp.StatusCode != http.StatusOK:
		return SGDBAssetPage{}, fmt.Errorf("unexpected SteamGridDB response status (HTTP %d)", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
	if err != nil {
		return SGDBAssetPage{}, fmt.Errorf("failed to read SteamGridDB response: %w", err)
	}

	var raw sgdbListResponse
	if err := json.Unmarshal(body, &raw); err != nil {
		return SGDBAssetPage{}, fmt.Errorf("malformed SteamGridDB JSON response: %w", err)
	}

	if !raw.Success {
		if len(raw.Errors) > 0 {
			return SGDBAssetPage{}, fmt.Errorf("SteamGridDB API error: %s", strings.Join(raw.Errors, "; "))
		}
		return SGDBAssetPage{}, fmt.Errorf("SteamGridDB API returned success=false")
	}

	assets := make([]SGDBAsset, 0, len(raw.Data))
	for _, item := range raw.Data {
		assets = append(assets, SGDBAsset{
			ID:       item.ID,
			URL:      item.URL,
			ThumbURL: item.Thumb,
			Width:    item.Width,
			Height:   item.Height,
			Style:    item.Style,
			Mime:     item.Mime,
			Author:   item.Author.Name,
			Score:    item.Score,
			NSFW:     item.NSFW,
			Humor:    item.Humor,
			Epilepsy: item.Epilepsy,
		})
	}

	hasMore := raw.Limit > 0 && (raw.Page+1)*raw.Limit < raw.Total
	return SGDBAssetPage{
		Assets:  assets,
		Page:    raw.Page,
		HasMore: hasMore,
	}, nil
}

func isValidSGDBKind(kind SGDBAssetKind) bool {
	switch kind {
	case SGDBAssetKindHeroes, SGDBAssetKindLogos, SGDBAssetKindGrids:
		return true
	default:
		return false
	}
}

func isNumericAppID(appID string) bool {
	if appID == "" {
		return false
	}
	for i := 0; i < len(appID); i++ {
		if appID[i] < '0' || appID[i] > '9' {
			return false
		}
	}
	return true
}

func isSteamGridDBHost(rawURL string) bool {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || !strings.EqualFold(parsed.Scheme, "https") {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	return host == "steamgriddb.com" || strings.HasSuffix(host, ".steamgriddb.com")
}
