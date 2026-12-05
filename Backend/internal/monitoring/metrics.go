package monitoring

import (
	"fmt"
	"net/http"
	"sync/atomic"
	"time"
)

type Metrics struct {
	requests atomic.Uint64
	failures atomic.Uint64
	bytes    atomic.Uint64
	latency  atomic.Uint64
}

func New() *Metrics { return &Metrics{} }

func (m *Metrics) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		writer := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(writer, r)
		m.requests.Add(1)
		m.bytes.Add(uint64(writer.bytes))
		m.latency.Add(uint64(time.Since(started).Microseconds()))
		if writer.status >= http.StatusInternalServerError {
			m.failures.Add(1)
		}
	})
}

func (m *Metrics) Handler() http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		fmt.Fprintln(w, "# HELP objectstore_api_http_requests_total Total HTTP requests handled by the API.")
		fmt.Fprintln(w, "# TYPE objectstore_api_http_requests_total counter")
		fmt.Fprintf(w, "objectstore_api_http_requests_total %d\n", m.requests.Load())
		fmt.Fprintln(w, "# HELP objectstore_api_http_failures_total HTTP responses with status 5xx.")
		fmt.Fprintln(w, "# TYPE objectstore_api_http_failures_total counter")
		fmt.Fprintf(w, "objectstore_api_http_failures_total %d\n", m.failures.Load())
		fmt.Fprintln(w, "# HELP objectstore_api_http_response_bytes_total Bytes written in HTTP responses.")
		fmt.Fprintln(w, "# TYPE objectstore_api_http_response_bytes_total counter")
		fmt.Fprintf(w, "objectstore_api_http_response_bytes_total %d\n", m.bytes.Load())
		fmt.Fprintln(w, "# HELP objectstore_api_http_request_duration_microseconds_total Total request duration in microseconds.")
		fmt.Fprintln(w, "# TYPE objectstore_api_http_request_duration_microseconds_total counter")
		fmt.Fprintf(w, "objectstore_api_http_request_duration_microseconds_total %d\n", m.latency.Load())
	}
}

type statusWriter struct {
	http.ResponseWriter
	status      int
	bytes       int64
	wroteHeader bool
}

func (w *statusWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(data []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	n, err := w.ResponseWriter.Write(data)
	w.bytes += int64(n)
	return n, err
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
