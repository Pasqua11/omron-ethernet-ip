# Integrating the Omron EtherNet/IP driver into FUXA

This adds a new device type, **OmronEthernetIP**, to [FUXA](https://github.com/frangoteam/FUXA)
so it can talk to Omron NJ/NX PLCs. The driver
([omron-ethernetip/index.js](omron-ethernetip/index.js)) is a thin wrapper
around the [`omron-ethernet-ip`](https://www.npmjs.com/package/omron-ethernet-ip)
npm package.

FUXA's built-in `EthernetIP` driver uses the PCCC protocol (Allen-Bradley) and
cannot communicate with Omron controllers — this is a separate, independent
driver.

## How this fits FUXA's driver model

FUXA has no drop-in plugin system for **device types**: every driver
(`SiemensS7`, `ModbusTCP`, `OPCUA`, `EthernetIP`, ...) is wired into the core
with a few hard-coded lines in `server/runtime/devices/device.js`. A new
device type therefore always needs those small core edits (step 2 below).

What FUXA's plugin system *does* provide is **optional, on-demand installation
of a driver's npm dependency**. Drivers split into two groups:

- **Bundled** (`Modbus`, `OPCUA`) — the npm package is a dependency in
  `server/package.json`, installed for every FUXA instance.
- **Optional plugin** (`EthernetIP`/`nodepccc`, `SiemensS7`/`node-snap7`,
  `BACnet`, `GPIO`, `ODBC`) — the npm package is **not** in
  `server/package.json`; it is registered in
  `server/runtime/plugins/index.js` and installed on demand through FUXA's
  plugin manager.

This driver follows the **optional plugin** model, exactly like the existing
`EthernetIP` (`nodepccc`) driver: `omron-ethernet-ip` is never a hard
dependency of FUXA. If it is not installed, the `OmronEthernetIP` device type
is simply unavailable and FUXA still starts normally.

## 1. Add the driver wrapper

Copy the [omron-ethernetip/](omron-ethernetip) folder to:

```
<FUXA>/server/runtime/devices/omron-ethernetip/index.js
```

The wrapper resolves `omron-ethernet-ip` lazily — first a direct `require`,
then the plugin manager — so it loads cleanly whether or not the package is
present.

## 2. Register the device type — `server/runtime/devices/device.js`

Four small edits, the same shape every built-in driver has.

**a.** After the other driver requires near the top:

```js
var EthernetIPclient = require('./ethernetip');
var OmronEthernetIPclient = require('./omron-ethernetip'); // add this
```

**b.** In the `Device` constructor, after the `EthernetIP` branch:

```js
} else if (data.type === DeviceEnum.OmronEthernetIP) {
    if (!OmronEthernetIPclient) {
        return null;
    }
    comm = OmronEthernetIPclient.create(data, logger, events, manager, runtime);
}
```

**c.** In `loadPlugin()`, after the `EthernetIP` branch:

```js
} else if (type === DeviceEnum.OmronEthernetIP) {
    OmronEthernetIPclient = require(module);
}
```

**d.** In the `DeviceEnum` object:

```js
EthernetIP: 'EthernetIP',
OmronEthernetIP: 'OmronEthernetIP', // add this
```

## 3. Register the optional plugin — `server/runtime/plugins/index.js`

This is the step that keeps `omron-ethernet-ip` an **optional** dependency
instead of a bundled one. Alongside the other `plugins[...]` entries, next to
the `nodepccc` / `EthernetIP` line:

```js
plugins['omron-ethernet-ip'] = new Plugin(
  'omron-ethernet-ip', './omron-ethernetip', 'OmronEthernetIP',
  '0.0.1', PluginGroupType.connectionDevice, true
);
```

The arguments mirror the `EthernetIP` entry: npm package name, driver module,
device type, version, plugin group, and the `dinamic` flag (`true`) so FUXA's
plugin manager can install/uninstall it at runtime.

**Do not add `omron-ethernet-ip` to `server/package.json`.** Registering it
here — and nowhere else — is what makes it an optional, on-demand plugin.

## 4. Client / Angular UI — `client/src/app/_models/device.ts`

To configure an Omron device from the FUXA editor, the Angular client must
also know the new type. Add `OmronEthernetIP` to the `DeviceType` enum, and
let the connection editor show an **address** field (`host:port`, e.g.
`192.168.250.1:44818`) — the `EthernetIP` type is the closest reference.
Rebuild the client (`npm run build`).

For a server-only test without rebuilding the client, a device can be added
straight into the project database (`server/_appdata/project.fuxap.db`,
`devices` table) with `"type":"OmronEthernetIP"`.

## 5. Installing the `omron-ethernet-ip` package

Once step 3 is in place, the plugin appears in FUXA's plugin manager
(**Settings ▸ Plugins**) and can be installed from there; it is placed in the
package directory and loaded automatically.

For development it can also be installed straight into `node_modules` without
recording it as a dependency:

```
cd <FUXA>/server
npm install omron-ethernet-ip --no-save
```

## Device configuration

| Field | Value |
|---|---|
| Type | `OmronEthernetIP` |
| Address | `<plc-ip>:44818` (e.g. `192.168.250.1:44818`) |
| Polling | 1000 ms recommended |

Each tag's **address** is the Omron variable name (e.g. `PV_Temper_ETC1`,
`Ricetta_Edit.Tim_ETC1_1_min`, `Allarme_Bit[13]`). Reads and writes go
through the standard FUXA tag mechanism — no Script Actions needed.

## Notes

- The CIP data type of a tag is discovered automatically on write.
- Polling reads tags one per request; keep the configured tag set to what the
  active views need.
- Whole-array and whole-structure tags: read individual elements/members by
  address (`Allarme_Bit[13]`, `Ricetta_Edit.Tim_ETC1_1_min`).
