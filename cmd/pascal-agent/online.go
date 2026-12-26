package main

import (
	"context"
	"errors"
	"flag"
	"io"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/uplink"
)

func online(ctx context.Context, args []string, in io.Reader, diag io.Writer) error {
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	file := flags.String("identity", "", "device file")
	bad := errors.New("invalid agent arguments")
	if args[0] == "pair" || args[0] == "probe-pair" {
		server := flags.String("server", uplink.DefaultServer, "HTTPS origin")
		ca := flags.String("ca", "", "private CA certificate")
		host := flags.String("host", "", "host")
		var domains string
		if args[0] == "probe-pair" {
			flags.StringVar(&domains, "domains", "", "allowed domains or exact public HTTP(S) URLs with non-root paths")
		}
		if flags.Parse(args[1:]) != nil || flags.NArg() != 0 || *file == "" {
			return bad
		}
		if args[0] == "probe-pair" {
			return uplink.PairProbe(ctx, *file, *server, *host, *ca, domains, in)
		}
		return uplink.Pair(ctx, *file, *server, *host, *ca, in)
	}
	if args[0] == "probe" {
		if flags.Parse(args[1:]) != nil || flags.NArg() != 0 || *file == "" {
			return bad
		}
		c, err := uplink.Load(*file)
		if err != nil {
			return err
		}
		return c.RunProbe(ctx, diag)
	}
	var cfg agent.Config
	discoveryFlags(flags, &cfg)
	if flags.Parse(args[1:]) != nil || flags.NArg() != 0 || cfg.ConfigFD != 0 || cfg.DockerListFD != 0 {
		return bad
	}
	c, err := uplink.Load(*file)
	if err != nil {
		return err
	}
	cfg.Host = c.Host()
	if !cfg.Valid() {
		return bad
	}
	return c.Run(ctx, func() discovery.Snapshot { s, _ := agent.Discover(cfg); return s }, diag)
}
