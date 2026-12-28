package business

import (
	"bufio"
	"io"

	"os"
	"strconv"
	"strings"
)

// Observe only the configured port in this network namespace. UDP connect
// would succeed even when no application is bound to the port.
func BoundUDP(r io.Reader, port int) (bool, error) {
	scan := bufio.NewScanner(r)
	for scan.Scan() {
		fields := strings.Fields(scan.Text())
		if len(fields) < 4 || fields[3] != "07" {
			continue
		}
		_, p, ok := strings.Cut(fields[1], ":")
		if n, err := strconv.ParseUint(p, 16, 16); ok && err == nil && int(n) == port {
			return true, nil
		}
	}
	return false, scan.Err()
}

func UDPBinding(root string, port int) (*bool, error) {
	var bound bool
	for _, file := range []string{"udp", "udp6"} {
		f, err := os.Open(root + "/" + file)
		if file == "udp6" && os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		bound, err = BoundUDP(f, port)
		f.Close()
		if err != nil {
			return nil, err
		}
		if bound {
			break
		}
	}
	return &bound, nil
}
