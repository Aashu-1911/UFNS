package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"sync"
	"time"
)

type LiveTelemetry struct {
	Timestamp      string  `json:"timestamp"`
	ActiveCity     string  `json:"active_city"`
	RadarStation   string  `json:"radar_station"`
	RadarStatus    string  `json:"radar_status"`
	RadarFrames    int     `json:"radar_frames_count"`
	PrecipRateMMH  float64 `json:"precip_rate_mmh"`
	PrecipSource   string  `json:"precip_source"`
	TempC          float64 `json:"temp_c"`
	HumidityPct    float64 `json:"humidity_pct"`
	TideLevelM     float64 `json:"tide_level_m"`
	NWPModel       string  `json:"nwp_model"`
	EngineThroughput string `json:"engine_throughput"`
}

type StreamHub struct {
	mu        sync.RWMutex
	telemetry LiveTelemetry
}

var hub = &StreamHub{
	telemetry: LiveTelemetry{
		ActiveCity:       "MUMBAI",
		RadarStation:     "Mumbai Colaba (DWR-C01) [CACHED/SIMULATED FALLBACK]",
		RadarStatus:      "SYNTHETIC_FALLBACK_NO_LIVE_DWR",
		RadarFrames:      0,
		PrecipRateMMH:    0.0,
		PrecipSource:     "Synthetic Fallback Telemetry (Not Observed IMD DWR)",
		TempC:            28.4,
		HumidityPct:      86.0,
		TideLevelM:       1.25,
		NWPModel:         "Unavailable (Awaiting NCMRWF NCUM/GRIB2)",
		EngineThroughput: "Go 1.22 Goroutine Stream",
	},
}

func telemetryHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")

	hub.mu.RLock()
	data := hub.telemetry
	data.Timestamp = time.Now().UTC().Format(time.RFC3339)
	hub.mu.RUnlock()

	json.NewEncoder(w).Encode(data)
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{
		"status":  "ONLINE",
		"engine":  "UFNS Go Real-Time Microservice v4.0",
		"runtime": "Go 1.22 Goroutine Stream",
	})
}

// Background Synthetic Fallback Heartbeat (never labeled as live observed DWR)
func startIngestWorker() {
	ticker := time.NewTicker(3 * time.Second)
	go func() {
		for range ticker.C {
			hub.mu.Lock()
			hub.telemetry.Timestamp = time.Now().UTC().Format(time.RFC3339)
			hub.mu.Unlock()
		}
	}()
}

func main() {
	port := os.Getenv("GO_STREAM_PORT")
	if port == "" {
		port = "8080"
	}

	startIngestWorker()

	http.HandleFunc("/api/v1/stream/telemetry", telemetryHandler)
	http.HandleFunc("/api/v1/stream/health", healthHandler)

	addr := fmt.Sprintf(":%s", port)
	log.Printf("[UFNS Go Engine] High-concurrency telemetry streaming service active on %s\n", addr)
	if err := http.ListenAndServe(addr, nil); err != nil {
		log.Fatalf("Failed to start Go streaming server: %v", err)
	}
}
