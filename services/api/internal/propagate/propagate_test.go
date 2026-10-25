package propagate

import (
	"math"
	"testing"
	"time"
)

// Catalog numbers past 99999 arrive in Alpha-5 form ("A0829" = 100829). They
// must propagate like any other TLE instead of crashing the parser.
func TestAlpha5TLEPropagates(t *testing.T) {
	l1 := "1 A0829U 26223A   26297.19765226  .00002976  00000-0  21802-3 0  9998"
	l2 := "2 A0829  37.8647 118.0605 0014659 150.6021 209.5565 15.04050839  4244"
	p := New(100829, "STRIX-12", l1, l2).At(time.Date(2026, 10, 24, 6, 0, 0, 0, time.UTC))

	if p.NoradID != 100829 {
		t.Fatalf("norad id = %d", p.NoradID)
	}
	if math.Abs(p.Lat) > 38 || p.AltitudeKM < 300 || p.AltitudeKM > 700 {
		t.Fatalf("implausible position for a 37.9° LEO orbit: %+v", p)
	}
}

func TestNumericSatnumLeavesClassicTLEAlone(t *testing.T) {
	l1 := "1 25544U 98067A   26297.20915682  .00007800  00000+0  14938-3 0  9991"
	if got := numericSatnum(l1); got != l1 {
		t.Fatalf("classic TLE changed: %q", got)
	}
}
