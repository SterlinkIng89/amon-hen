package backend

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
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
	ErrSGDBNoKey              = errors.New("SteamGridDB API key is not configured")
	sgdbBaseURL               = "https://www.steamgriddb.com/api/v2"
	sgdbHTTPClient            = &http.Client{Timeout: 10 * time.Second}
	sgdbPreviewMaxBytes int64 = 15 * 1024 * 1024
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
	params.Set("nsfw", sgdbFilterParam(filter.NSFW))
	params.Set("humor", sgdbFilterParam(filter.Humor))
	params.Set("page", strconv.Itoa(page))

	base := strings.TrimRight(sgdbBaseURL, "/")
	endpoint := fmt.Sprintf("%s/%s/steam/%s?%s", base, kind, cleanAppID, params.Encode())

	req, err := http.NewRequest(http.MethodGet, endpoint, nil)
	if err != nil {
		return SGDBAssetPage{}, fmt.Errorf("failed to build SteamGridDB request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := doSGDBRequest(req, "SteamGridDB request", false)
	if err != nil {
		return SGDBAssetPage{}, err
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

// FetchSteamGridDBPreview downloads a full-size SteamGridDB image into memory
// and returns it as a base64 data URL without writing anything to disk.
func (a *App) FetchSteamGridDBPreview(assetURL string) (string, error) {
	data, mediaType, err := fetchSGDBImageBytes(assetURL, "SteamGridDB preview", sgdbPreviewMaxBytes)
	if err != nil {
		return "", err
	}
	return "data:" + mediaType + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

func fetchSGDBImageBytes(assetURL string, label string, maxBytes int64) ([]byte, string, error) {
	target := strings.TrimSpace(assetURL)
	if !isSteamGridDBHost(target) {
		return nil, "", errors.New("invalid SteamGridDB asset URL: must be an https URL on steamgriddb.com")
	}

	req, err := http.NewRequest(http.MethodGet, target, nil)
	if err != nil {
		return nil, "", fmt.Errorf("failed to build %s request: %w", label, err)
	}

	resp, err := doSGDBRequest(req, label+" request", true)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("failed to fetch %s (HTTP %d)", label, resp.StatusCode)
	}

	mediaType, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil {
		return nil, "", fmt.Errorf("%s response has an invalid or missing Content-Type", label)
	}
	mediaType = strings.ToLower(mediaType)
	if !strings.HasPrefix(mediaType, "image/") {
		return nil, "", fmt.Errorf("%s response is not an image: %s", label, mediaType)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, "", fmt.Errorf("failed to read %s response: %w", label, err)
	}
	if int64(len(data)) > maxBytes {
		return nil, "", fmt.Errorf("%s exceeds maximum size of %d bytes", label, maxBytes)
	}
	if len(data) == 0 {
		return nil, "", fmt.Errorf("%s response is empty", label)
	}

	return data, mediaType, nil
}

func doSGDBRequest(req *http.Request, label string, enforceSGDBRedirects bool) (*http.Response, error) {
	client := sgdbHTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	if enforceSGDBRedirects && client.CheckRedirect == nil {
		clientCopy := *client
		clientCopy.CheckRedirect = func(nextReq *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("stopped after 10 redirects")
			}
			if !isSteamGridDBHost(nextReq.URL.String()) {
				return errors.New("redirect target is not an https steamgriddb.com host")
			}
			return nil
		}
		client = &clientCopy
	}

	resp, err := client.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return nil, fmt.Errorf("%s failed (%s): %w", label, urlErr.Op, urlErr.Err)
		}
		return nil, fmt.Errorf("%s failed: %w", label, err)
	}
	return resp, nil
}

func sgdbFilterParam(include bool) string {
	if include {
		return "any"
	}
	return "false"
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
