package accesspolicy

import (
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

func NormalizeOrigins(values []string) ([]string, error) {
	if len(values) > 50 {
		return nil, errors.New("at most 50 allowed origins may be configured")
	}
	origins := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		origin, err := NormalizeOrigin(value)
		if err != nil {
			return nil, errors.New("allowed_origins must contain exact http or https origins without paths, query strings, or wildcards")
		}
		if _, exists := seen[origin]; exists {
			continue
		}
		seen[origin] = struct{}{}
		origins = append(origins, origin)
	}
	return origins, nil
}

func NormalizeOrigin(value string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(value))
	if err != nil || parsed.Opaque != "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.Path != "" && parsed.Path != "/") || strings.HasSuffix(parsed.Host, ":") || strings.Contains(parsed.Host, "*") {
		return "", errors.New("invalid origin")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || parsed.Hostname() == "" {
		return "", errors.New("invalid origin")
	}
	host := strings.ToLower(parsed.Hostname())
	port := parsed.Port()
	if port != "" {
		portNumber, err := strconv.Atoi(port)
		if err != nil || portNumber < 1 || portNumber > 65535 {
			return "", errors.New("invalid origin")
		}
		if (scheme == "http" && port == "80") || (scheme == "https" && port == "443") {
			port = ""
		} else {
			host = net.JoinHostPort(host, port)
		}
	} else if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	return scheme + "://" + host, nil
}

// SetCORSHeaders validates a browser Origin and adds read-only CORS headers.
// An empty allowlist is accepted only when the caller explicitly permits any origin.
func SetCORSHeaders(w http.ResponseWriter, r *http.Request, allowedOrigins []string, allowAny bool) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	normalized, err := NormalizeOrigin(origin)
	if err != nil {
		return false
	}
	allowed := allowAny
	if !allowed {
		for _, configured := range allowedOrigins {
			if normalized == configured {
				allowed = true
				break
			}
		}
	}
	if !allowed {
		return false
	}
	w.Header().Add("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Accept, Range, X-Bucket-Token")
	w.Header().Set("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, ETag, X-Checksum-SHA256, X-Object-Id")
	w.Header().Set("Access-Control-Max-Age", "600")
	return true
}
