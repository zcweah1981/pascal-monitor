package intake

import (
	"context"
	"database/sql/driver"
	"errors"

	"modernc.org/sqlite"
)

// Preserve the driver's context support and the online backup API.
type sqliteConn interface {
	driver.Conn
	driver.ConnBeginTx
	driver.ConnPrepareContext
	driver.ExecerContext
	driver.QueryerContext
	driver.Pinger
	driver.SessionResetter
	driver.Validator
	NewBackup(string) (*sqlite.Backup, error)
}

type sqliteConnector struct {
	dsn    string
	driver sqlite.Driver
}

func (c *sqliteConnector) Driver() driver.Driver { return &c.driver }
func (c *sqliteConnector) Connect(context.Context) (driver.Conn, error) {
	raw, err := c.driver.Open(c.dsn)
	if err != nil {
		return nil, err
	}
	conn, ok := raw.(sqliteConn)
	if !ok {
		raw.Close()
		return nil, errors.New("incompatible SQLite driver")
	}
	return &guardedConn{sqliteConn: conn}, nil
}

// The online backup belongs to this exact native connection. SQLite
// mirrors intervening writes from it into pages already copied.
type guardedConn struct {
	sqliteConn
	copying *sqlite.Backup
}

func (c *guardedConn) finishCopy() error {
	if c.copying == nil {
		return nil
	}
	b := c.copying
	c.copying = nil
	return b.Finish()
}
func (c *guardedConn) Close() error {
	return errors.Join(c.finishCopy(), c.sqliteConn.Close())
}

func (c guardedConn) Begin() (driver.Tx, error) {
	return c.BeginTx(context.Background(), driver.TxOptions{})
}
func (c guardedConn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	tx, err := c.sqliteConn.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return guardedTx{tx}, nil
}

type guardedTx struct{ driver.Tx }

// SQLite can leave a transaction open on SQLITE_BUSY. database/sql already
// considers the Tx done, so roll back here, before it releases the connection.
func (tx guardedTx) Commit() error {
	if err := tx.Tx.Commit(); err != nil {
		return errors.Join(err, tx.Rollback())
	}
	return nil
}

func (tx guardedTx) Rollback() error {
	if err := tx.Tx.Rollback(); err != nil {
		return errors.Join(err, driver.ErrBadConn)
	}
	return nil
}
