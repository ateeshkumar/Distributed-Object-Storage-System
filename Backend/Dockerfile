FROM golang:1.26.11-alpine3.24 AS builder

ARG APP=api
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/objectstore ./cmd/${APP}

FROM alpine:3.24
LABEL org.opencontainers.image.title="ObjectStore backend" \
      org.opencontainers.image.licenses="MIT"
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 objectstore \
    && adduser -S -D -H -u 10001 -G objectstore objectstore \
    && mkdir -p /data /tmp/objectstore \
    && chown -R objectstore:objectstore /data /tmp/objectstore

COPY --from=builder /out/objectstore /usr/local/bin/objectstore
USER 10001:10001
EXPOSE 8080 9090
ENTRYPOINT ["/usr/local/bin/objectstore"]
