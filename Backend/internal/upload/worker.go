package upload

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
)

func CleanupExpired(ctx context.Context, db *pgxpool.Pool) error {
	if _, err := db.Exec(ctx, `
		UPDATE multipart_uploads SET status = 'open', updated_at = NOW()
		WHERE status = 'completing' AND updated_at < NOW() - INTERVAL '10 minutes' AND expires_at > NOW()
	`); err != nil {
		return fmt.Errorf("reset stale multipart completions: %w", err)
	}
	if _, err := db.Exec(ctx, `
		UPDATE multipart_uploads SET status = 'expired', updated_at = NOW()
		WHERE status = 'open' AND expires_at <= NOW()
	`); err != nil {
		return fmt.Errorf("expire multipart uploads: %w", err)
	}
	if _, err := db.Exec(ctx, `
		DELETE FROM multipart_uploads
		WHERE status IN ('expired', 'aborted') AND updated_at < NOW() - INTERVAL '24 hours'
	`); err != nil {
		return fmt.Errorf("remove expired multipart uploads: %w", err)
	}
	if _, err := db.Exec(ctx, `
		DELETE FROM multipart_uploads
		WHERE status = 'completed' AND updated_at < NOW() - INTERVAL '24 hours'
	`); err != nil {
		return fmt.Errorf("remove completed multipart sessions: %w", err)
	}
	return nil
}
