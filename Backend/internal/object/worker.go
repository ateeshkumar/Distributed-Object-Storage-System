package object

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

func CleanupTempDirectories(root string) error {
	if err := os.MkdirAll(root, 0o750); err != nil {
		return fmt.Errorf("create object staging directory: %w", err)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return fmt.Errorf("read object staging directory: %w", err)
	}
	for _, entry := range entries {
		if entry.IsDir() && strings.HasPrefix(entry.Name(), "object-upload-") {
			if err := os.RemoveAll(filepath.Join(root, entry.Name())); err != nil {
				return fmt.Errorf("remove stale object staging directory %s: %w", entry.Name(), err)
			}
		}
	}
	return nil
}

func CleanupAbandoned(ctx context.Context, db *pgxpool.Pool) error {
	if _, err := db.Exec(ctx, `
		DELETE FROM objects WHERE status = 'pending' AND updated_at < NOW() - INTERVAL '24 hours'
	`); err != nil {
		return fmt.Errorf("remove abandoned object uploads: %w", err)
	}
	return nil
}
