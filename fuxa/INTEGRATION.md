# Integrating the Omron EtherNet/IP driver into FUXA

This adds a new device type, **OmronEthernetIP**, to [FUXA](https://github.com/frangoteam/FUXA)
so it can talk to Omron NJ/NX PLCs. The driver ([omron-ethernetip/index.js](omron-ethernetip/index.js))
is a thin wrapper around the `omron-ethernet-ip` npm package.

FUXA's built-in `EthernetIP` driver uses the PCCC protocol (Allen-Bradley) and
cannot communicate with Omron controllers — this is a separate driver.

FUXA has no drop-in driver system: a new device type must be registered in the
FUXA source. The server-side changes below are small and self-contained.

## 1. Install the library

From the FUXA `server` directory:

```
npm install omron-ethernet-ip
```

The driver's `create()` resolves the package from `node_modules` directly, so
the FUXA plugin manager is not required.

## 2. Add the driver

Copy the [omron-ethernetip/](omron-ethernetip) folder to:

```
<FUXA>/server/runtime/devices/omron-ethernetip/index.js
```

## 3. Register the device type — `server/runtime/devices/device.js`

Four small edits.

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

## 4. Plugin registration (optional)

Only needed if you want FUXA's plugin manager to auto-install the package.
In `server/runtime/plugins/index.js`, alongside the other `plugins[...]` entries:

```js
plugins['omron-ethernet-ip'] = new Plugin(
  'omron-ethernet-ip', './omron-ethernetip', 'OmronEthernetIP',
  '0.0.1', PluginGroupType.connectionDevice, true
);
```

If you installed the library in step 1, this step can be skipped.

## 5. Client / Angular UI

To configure an Omron device from the FUXA editor, the Angular client must also
know the new type. In `client/src/app/_models/device.ts` add `OmronEthernetIP`
to the `DeviceType` enum, and let the connection editor show an **address**
field (`host:port`, e.g. `192.168.250.1:44818`) — the `EthernetIP` type is the
closest reference. The client must then be rebuilt (`npm run build`).

For a server-only test without rebuilding the client, a device can be added
straight into the project database (`server/_appdata/project.fuxap.db`,
`devices` table) with `"type":"OmronEthernetIP"`.

## Device configuration

| Field | Value |
|---|---|
| Type | `OmronEthernetIP` |
| Address | `<plc-ip>:44818` (e.g. `192.168.250.1:44818`) |
| Polling | 1000 ms recommended |

Each tag's **address** is the Omron variable name (e.g. `PV_Temper_ETC1`,
`Ricetta_Edit.Tim_ETC1_1_min`, `Allarme_Bit[13]`). Reads and writes go through
the standard FUXA tag mechanism — no Script Actions needed.

## Notes

- The CIP data type of a tag is discovered automatically on write.
- Polling reads tags one per request; keep the configured tag set to what the
  active views need.
- Whole-array and whole-structure tags: read individual elements/members by
  address (`Allarme_Bit[13]`, `Ricetta_Edit.Tim_ETC1_1_min`).
