# Energy & Resource Measurement Methodology

## What Is Measured vs. Not Measured
- **Measured in Runtime**:
  - Self-reported per-task render duration (`render_ms`, aggregated into `compute_hours_reported`).
  - OS process RSS memory (`process.memoryUsage().rss`) and system `/proc/meminfo`.
  - Linux/Android thermal zones (`/sys/class/thermal/thermal_zone*/temp`) and battery capacity/charging state (`/sys/class/power_supply/*` or `termux-battery-status`).
- **NOT Measured (`power_watts: null`)**:
  - Wall or battery electrical power draw in Watts / Watt-hours.
  - Energy cost per generated image or video.

## Required Hardware Instrumentation for Real Energy Benchmarks
To measure real energy consumption on a smartphone + laptop cluster:
1. Connect an inline USB-C power meter (e.g., Power-Z / FNB58 logging at >= 10 Hz) between charger and phone, or record Android `BatteryManager.BATTERY_PROPERTY_CURRENT_NOW` * voltage over a fixed 5-minute render workload with screen brightness locked.
2. Measure idle baseline Watts for 60 seconds before launching `cinecluster_worker.py`.
3. Record total Watt-hours (`Wh`) consumed during the job and compute `Wh / completed_tasks`.
4. Never extrapolate electrical energy solely from CPU load or wall-clock seconds.
