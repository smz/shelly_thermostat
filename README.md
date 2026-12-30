## thermostat.js: A local virtual thermostat (for heating) using Shelly devices.

This virtual thermostat does not need any internet/cloud connection, nor integration into any home automation hub.

The thermostat is meant to run as a script on a Shelly device (tested on a Mini 1 G3) whose relay
will be used to turn on/off the heating system.

Besides, a Shelly (or any other brand) sensor will be used to measure the ambient temperature.\
That sensor must be able to report the measured temperature by calling via HTTP an endpoint defined by this script.

The @meta directive at the top of the script makes it create (and own) four virtual components
plus a group containing them, referenced in the script by their role through Script.getVcHandle(role).
This requires a firmware version supporting script-managed virtual components and groups (2.2.0 or later).

The virtual components are:
1.    "thermostat_control": a "boolean" to control the state (ON/OFF) of the virtual thermostat
2.    "measured_t": a "number" (label) updated by the sensor with current ambient temperature
3.    "target_t": a "number" (slider) used to set the target temperature
4.    "heating": a "boolean" (label) reflecting the state of the relay
5.    "thermostat_group": a group named "Thermostat" holding the four components above

The virtual components are reconciled with the @meta declaration every time the script starts (so changes made
to their configuration elsewhere are overwritten) and are deleted together with the script.
Their numeric IDs are assigned by the device: look them up in the web UI if you need them.

Interaction with the virtual components can be accomplished via the web UI or the Shelly Smart Control app.
 
Temperature hysteresis is expected to be handled by the sensor (it only reports when the temperature
changes by a configured amount).

The script adds two protections (both configurable):
- min_switch_interval_s: minimum time (in seconds) between two changes of the relay
- sensor_timeout_s: if no new measurement is received for this long (seconds), the sensor is
considered stale (*dead battery, lost Wi-Fi...*) and the relay is turned OFF.\
As soon as a new measurement arrives the thermostat resumes normal operation\
0 disables the check. Choose a timeout of about 3 times the sensor reporting period (*e.g. ~20 minutes if an +H&T G3 is
USB powered, ~90 minutes if it is battery powered*).

On the sensor an action must be defined to act on temperature reports and there are two ways to do it:

  **A.** (recommended) call the endpoint provided by this script, so that every report is noticed,
     and acted upon immediatly, even when the temperature is identical to the previous one:
```
http://<thermostat_IP_address>/script/<script_ID>/measure?t=$temperature
```
such as:
```
http://192.168.0.100/script/1/measure?t=$temperature
```
  **B.** set the virtual number directly, using the ID that the device assigned to "measured_t".\
     This works, but the script only notices reports that CHANGE the value, so with a steady temperature the sensor
     could be wrongly considered stale. Besides, the change will be acted upon only at the next watchdog event:

```
http://<thermostat_IP_address>/rpc/Number.Set?id=<measured_t_component_ID>&value=$temperature
```
such as:
```
http://192.168.0.100/rpc/Number.Set?id=200&value=$temperature
```

>[!TIP]
>Schedules can be implemented locally on the Shelly device, modifying the state of the "thermostat_control" component and/or the value of the "target_t" component.

>[!TIP]
>To make visually evident the state of the heating system, you can add icons to the "heating" virtual component by pulling your icons from a web site you own by changing the "heating" `"meta": {"ui":}` definition from:
>```
>"meta": {"ui": {"view": "label", "titles": ["OFF", "ON"]}}
>```
>to:
>```
>"meta": {"ui": {"view": "label", "titles": ["OFF", "ON"], "buttonIcons": ["https://<my-site>/off.png", "https://<my-site>/on.png"]}}
>```
