// Command pascal-server serves the Agent API. Administrative operations are local only.
package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/intake"
)

var different = errors.New("backup contents differ")

func main() {
	if err := run(os.Args[1:]); err != nil {
		if errors.Is(err, different) {
			os.Exit(2)
		}
		fmt.Fprintln(os.Stderr, "接入服务操作失败，请检查参数、私有目录、数据库、证书和监听地址")
		os.Exit(1)
	}
}

func run(args []string) error {
	invalid := errors.New("invalid flags")
	if len(args) == 0 {
		return invalid
	}
	flags := flag.NewFlagSet("pascal-server "+args[0], flag.ContinueOnError)
	dir := flags.String("state", "", "private database directory (0700)")
	postgres := flags.String("postgres-file", "", "private file containing a PostgreSQL URL")
	against := flags.String("against", "", "second backup for offline comparison")
	copyDir := flags.String("backup", "", "new backup path or restore source")
	space := flags.String("workspace", "", "workspace")
	host := flags.String("host", "", "host")
	user := flags.String("user", "", "initial owner")
	revision := flags.Int("revision", 0, "historical scan (0: latest)")
	addr := flags.String("listen", "127.0.0.1:9443", "listen address")
	cert := flags.String("cert", "", "TLS certificate")
	key := flags.String("key", "", "TLS key")
	local := flags.Bool("local-http", false, "loopback only, for local TLS termination")
	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 || *dir == "" {
		return invalid
	}
	if args[0] == "compare" {
		if *against == "" || *copyDir == "" || *postgres != "" {
			return invalid
		}
		diff, err := intake.CompareBackups(*dir, *copyDir, *against)
		if err != nil {
			return err
		}
		if err = json.NewEncoder(os.Stdout).Encode(diff); err != nil {
			return err
		}
		if !diff.Equal {
			return different
		}
		return nil
	}
	if *against != "" {
		return invalid
	}
	if args[0] == "restore" {
		if *postgres != "" {
			return intake.RestorePostgres(*copyDir, *dir, *postgres)
		}
		return intake.Restore(*copyDir, *dir)
	}
	if args[0] == "backup" {
		if *copyDir == "" {
			return invalid
		}
		marker := "intake.sqlite"
		if *postgres != "" {
			marker = "postgres.id"
		}
		if _, err := os.Stat(filepath.Join(*dir, marker)); err != nil {
			return invalid
		}
	} else if args[0] != "serve" && args[0] != "bootstrap" && args[0] != "recover-owner" && (*space == "" || *host == "") {
		return invalid
	}
	var db *intake.Store
	var err error
	if *postgres != "" {
		db, err = intake.OpenPostgres(*dir, *postgres)
	} else {
		db, err = intake.Open(*dir)
	}
	if err != nil {
		return err
	}
	defer db.Close()
	switch args[0] {
	case "backup":
		return db.Backup(context.Background(), *copyDir)
	case "bootstrap", "recover-owner":
		code, err := db.OwnerCode(*user, *space, args[0] == "recover-owner")
		if err != nil {
			return err
		}
		_, err = fmt.Println(code)
		return err
	case "invite":
		code, err := db.Invite(*space, *host)
		if err != nil {
			return err
		}
		_, err = fmt.Println(code)
		return err
	case "revoke":
		return db.Revoke(*space, *host)
	case "status":
		s, err := db.Status(*space, *host, *revision)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(s)
	case "serve":
		ip, _, err := net.SplitHostPort(*addr)
		if err != nil || *local && (!net.ParseIP(ip).IsLoopback() || *cert != "" || *key != "") {
			return invalid
		}
		server := &http.Server{Handler: db.Handler(), TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
		listener, err := net.Listen("tcp", *addr)
		if err != nil {
			return err
		}
		defer listener.Close()
		stop, err := db.StartMonitoring(*dir)
		if err != nil {
			return err
		}
		defer stop()
		fmt.Fprintln(os.Stderr, "listening", listener.Addr())
		ctx, release := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
		defer release()
		done := make(chan error, 1)
		go func() {
			if *local {
				done <- server.Serve(listener)
			} else {
				done <- server.ServeTLS(listener, *cert, *key)
			}
		}()
		select {
		case err := <-done:
			return err
		case <-ctx.Done():
			drain, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			return server.Shutdown(drain)
		}
	}
	return invalid
}
