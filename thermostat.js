/* @meta {
  "vc": {
    "thermostat_control": {
      "type": "boolean",
      "config": {
        "name": "Thermostat control",
        "persisted": true,
        "default_value": false,
        "meta": {"ui": {"view": "toggle", "titles": ["OFF", "ON"]}}
      }
    },
    "measured_t": {
      "type": "number",
      "config": {
        "name": "Measured temperature",
        "persisted": true,
        "default_value": 20,
        "meta": {"ui": {"view": "label", "unit": "°C", "step": 0.1}}
      }
    },
    "target_t": {
      "type": "number",
      "config": {
        "name": "Target temperature",
        "persisted": true,
        "default_value": 20,
        "min": 5,
        "max": 30,
        "meta": {"ui": {"view": "slider", "unit": "°C", "step": 0.5}}
      }
    },
    "heating": {
      "type": "boolean",
      "config": {
        "name": "Heating",
        "persisted": true,
        "default_value": false,
        "meta": {"ui": {"view": "label", "titles": ["OFF", "ON"]}}
      }
    },
    "thermostat_group": {
      "type": "group",
      "config": {"name": "Thermostat"},
      "members": ["@thermostat_control", "@measured_t", "@target_t", "@heating"]
    }
  }
} */

// thermostat.js
// Version 2.0.1
// Copyright (c) 2024-2026 Sergio Manzi

let CONFIG = {
    relay_id: 0,                        // id of the switch driving the heating system
    min_switch_interval_s: 60,          // minimum time between two relay changes (seconds)
    sensor_timeout_s: 1080,             // no new measurement for this long => relay OFF (seconds), 0 = disabled
    endpoint_name: "measure",           // /script/<id>/<endpoint_name>?t=<temperature>, "" = no endpoint
    off_bypasses_interval: true,        // turning the thermostat OFF switches the relay off immediately
    watchdog_period_ms: 60013           // periodic re-evaluation, in case an event was missed
};

let h_control = Script.getVcHandle("thermostat_control");
let h_target = Script.getVcHandle("target_t");
let h_measured = Script.getVcHandle("measured_t");
let h_heating = Script.getVcHandle("heating");
let measured_t = h_measured.getValue();
let switch_component = "switch:" + CONFIG.relay_id;
let min_interval_ms = CONFIG.min_switch_interval_s * 1000;
let sensor_timeout_ms = CONFIG.sensor_timeout_s * 1000;

// Allow the very first switching to happen immediately after start
let last_change_ms = Shelly.getUptimeMs() - min_interval_ms;

// The sensor gets a full timeout period after script start to report
let last_measure_ms = Shelly.getUptimeMs() - sensor_timeout_ms;
let sensor_stale = false;
let delay_timer = null;

function log(msg) {
    print("[thermostat]", msg);
}

function cancel_delay() {
    if (delay_timer !== null) {
        Timer.clear(delay_timer);
        delay_timer = null;
    }
}

// Temperature formatted for the log; safe even if the value is not a number
// (so that the validity check in thermostat() is always reached)
function format_t(t) {
    return (typeof t === "number") ? t.toFixed(1) + "°C" : "invalid (" + t + ")";
}

function thermostat(reason) {
    let enabled = h_control.getValue();
    let target_t = h_target.getValue();

    let sw = Shelly.getComponentStatus(switch_component);
    if (!sw) {
        log("ERROR: " + switch_component + " not found");
        die("Missing switch component");
    }
    let relay_on = sw.output;
    h_heating.setValue(relay_on);

    // Stale sensor detection (logged only when the state changes)
    let stale = sensor_timeout_ms > 0 && (Shelly.getUptimeMs() - last_measure_ms) > sensor_timeout_ms;
    if (stale !== sensor_stale) {
        sensor_stale = stale;
        if (stale) {
            log("WARNING: no measurement received for more than " + CONFIG.sensor_timeout_s +
                " seconds: sensor considered stale, failing safe (relay OFF)");
        } else {
            log("New measurement received: resuming normal operation");
        }
    }

    log(reason +
        " - Thermostat is " + (enabled ? "ON" : "OFF") +
        ", target T is " + format_t(target_t) +
        ", measured T is " + format_t(measured_t) +
        (sensor_stale ? " (STALE)" : "") +
        ", relay is " + (relay_on ? "ON" : "OFF"));

    // Decide the wanted relay state
    let want_on;
    if (!enabled) {
        want_on = false;
    } else if (sensor_stale) {
        want_on = false;
    } else if (typeof measured_t !== "number" || typeof target_t !== "number") {
        log("WARNING: Invalid measured/target temperature, failing safe (relay OFF)");
        want_on = false;
    } else {
        want_on = measured_t < target_t;
    }

    if (want_on === relay_on) {
        // nothing to do (any pending change is obsolete)
        cancel_delay();
        return;
    }

    // Enforce the minimum interval between relay changes (for safety switching OFF is never delayed
    // when the sensor is stale, and optionally when the thermostat is turned OFF)
    let wait_ms = min_interval_ms - (Shelly.getUptimeMs() - last_change_ms);
    if (!want_on && (sensor_stale || (!enabled && CONFIG.off_bypasses_interval))) {
        wait_ms = 0;
    }
    if (wait_ms > 0) {
        if (delay_timer === null) {
            log("Relay should be " + (want_on ? "ON" : "OFF") +
                " while it is " + (relay_on ? "ON" : "OFF") +
                ", but its state changed too soon: delaying action for " + Math.round(wait_ms / 1000) + " seconds");
            delay_timer = Timer.set(wait_ms, false, function () {
                delay_timer = null;
                thermostat("Delayed action");
            });
        }
        return;
    }

    cancel_delay();
    log("Turning relay " + (want_on ? "ON" : "OFF"));
    let previous_change_ms = last_change_ms;
    last_change_ms = Shelly.getUptimeMs();
    Shelly.call("Switch.Set", { id: CONFIG.relay_id, on: want_on }, function (res, err_code, err_msg) {
        if (err_code !== 0) {
            log("WARNING: Switch.Set failed: " + err_code + " " + err_msg);
            last_change_ms = previous_change_ms;    // allow a retry at the next evaluation
        } else {
            h_heating.setValue(want_on);
        }
    });
}

// Endpoint called by the temperature sensor at every report: /script/<id>/<CONFIG.endpoint_name>?t=<temperature>
function on_measure(request, response) {
    let q = request.query || "";
    let pos = q.indexOf("t=");
    let value = null;
    if (pos >= 0) {
        let s = q.slice(pos + 2);
        let end = s.indexOf("&");
        if (end >= 0) {
            s = s.slice(0, end);
        }
        value = JSON.parse(s);      // returns null if s is not a valid number
    }
    if (typeof value !== "number") {
        log("WARNING: endpoint invalid query \"" + q + "\"");
        response.code = 400;
        response.body = "Bad request: expected ?t=<temperature>";
        response.send();
        return;
    }
    last_measure_ms = Shelly.getUptimeMs();
    h_measured.setValue(value);
    measured_t = value;
//  measured_t and h_measured.getValue() can be different because h_measured.setValue() is applied asynchronously
//  log("DEBUG - measured_t = " + format_t(measured_t));
//  log("DEBUG - h_measured.getValue() = " + format_t(h_measured.getValue()));
    response.code = 200;
    response.body = "OK";
    response.send();
    thermostat("Measurement received");
}

if (!h_control || !h_target || !h_measured || !h_heating) {
    log("ERROR: virtual components not found: check the @meta declaration at the top of the script");
    die("Missing virtual components");
} else {
    if (CONFIG.endpoint_name !== "") {
        HTTPServer.registerEndpoint(CONFIG.endpoint_name, on_measure);
    }

    h_control.on("change", function () { thermostat("Status changed"); });
    h_target.on("change", function () { thermostat("Target T changed"); });
    h_measured.on("change", function (event) { measured_t = event.value; last_measure_ms = Shelly.getUptimeMs(); });
    Timer.set(CONFIG.watchdog_period_ms, true, function () { thermostat("Watchdog"); });

    thermostat("Initialization");
}
