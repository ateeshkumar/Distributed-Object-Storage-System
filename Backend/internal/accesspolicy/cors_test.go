package accesspolicy

import (
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestNormalizeOrigins(t *testing.T) {
	got, err := NormalizeOrigins([]string{
		"https://Example.COM",
		"https://example.com:443/",
		"http://localhost:5173",
		"https://[::1]:8443",
	})
	if err != nil {
		t.Fatalf("NormalizeOrigins() error = %v", err)
	}
	want := []string{"https://example.com", "http://localhost:5173", "https://[::1]:8443"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("NormalizeOrigins() = %#v, want %#v", got, want)
	}
}

func TestNormalizeOriginRejectsNonOrigins(t *testing.T) {
	invalid := []string{
		"*",
		"https://*.example.com",
		"https://example.com/path",
		"https://example.com?x=1",
		"https://user@example.com",
		"ftp://example.com",
		"null",
		"https://example.com:",
		"https://example.com:abc",
		"https://example.com:65536",
	}
	for _, value := range invalid {
		t.Run(value, func(t *testing.T) {
			if _, err := NormalizeOrigin(value); err == nil {
				t.Fatalf("NormalizeOrigin(%q) succeeded; want an error", value)
			}
		})
	}
}

func TestSetCORSHeadersRequiresConfiguredOrigin(t *testing.T) {
	request := httptest.NewRequest("GET", "/", nil)
	request.Header.Set("Origin", "https://allowed.example")
	response := httptest.NewRecorder()
	if !SetCORSHeaders(response, request, []string{"https://allowed.example"}, false) {
		t.Fatal("SetCORSHeaders() rejected an allowed origin")
	}
	if got := response.Header().Get("Access-Control-Allow-Origin"); got != "https://allowed.example" {
		t.Fatalf("Access-Control-Allow-Origin = %q", got)
	}

	request.Header.Set("Origin", "https://other.example")
	response = httptest.NewRecorder()
	if SetCORSHeaders(response, request, []string{"https://allowed.example"}, false) {
		t.Fatal("SetCORSHeaders() accepted a disallowed origin")
	}
}
