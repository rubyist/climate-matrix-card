# Climate Matrix Card

A Home Assistant dashboard card that plots every room's temperature and humidity on one chart, so you can see at a glance which rooms are comfortable and which aren't.

![Climate Matrix card](images/screenshot.png)

- Shades your comfort zone on the chart and highlights the rooms outside it in the table
- Fits the axes to your readings
- Arranges labels so they don't pile up when rooms have similar readings
- Sorts by any column: click a header for ascending, again for descending, and again for your original order
- Links the chart and table: hover over a dot, label or row to light up all three
- Zooms in on one room when you click it
- Shows only the rooms you pick, one by one or as groups you define, remembered on each device
- Looks back in time: see every room at a past moment, or replay a time range as trails, and save the replay as a video
- Compares with an earlier day, drawing where each room was then as a faint ghost
- Works out how fast each room heats (or cools) while the system runs, and drifts while it's off
- Draws a fading trail behind each dot showing where the room was over the last hour, always or only on hover, with a glow wherever the heat, AC or fan was running
- Shows your thermostat's heat and cool setpoints as red and blue lines, and how far each room is from the thermostat's own reading
- Calculates the dew point, shown in red above 60 °F (15.6 °C), and draws curves of equal dew point across the chart
- Works in Fahrenheit or Celsius, following your Home Assistant settings

### Zooming in on a room

Click a room's dot, label or table row to see how it has moved. The chart shows only that room and its trail, with the axes fitted to the trail and a marker every 15 minutes. Its row is marked in the table. The chart glides into place while the other rooms fly off, and a trail that wasn't already showing draws itself in on the way. If your device is set to reduce motion, it switches without animating.

![Zoomed in on one room](images/zoomed.png)

Click another room's row to switch to it. Rows for `table_only` rooms zoom too, so you can see how the crawlspace or outdoors has been trending. To zoom out, click the same room again, the ✕ in the header, or an empty part of the chart.

### Looking back in time

Click the clock in the top corner to open the history picker:

- **Moment** shows every room as it was at a past time. Pick a day and drag the slider to scrub through it; the chart, table and setpoint lines follow.
- **Range** shows a stretch of time. Pick a preset (6 h, 12 h, 24 h, 3 d or 7 d) or set your own start and end. Each dot sits at the end of the range, and its trail covers the whole range. Press ▶ under the chart to play the range back: the dots move through it, the trails grow behind them, and the table, setpoint lines and heating glow follow along. Drag the bar to jump to any point.

  To save the playback as a video, press the download button at the end of the bar. The card plays the range frame by frame and saves an MP4 at 1920×1080. The video shows the chart as it looks right then, zoomed in or comparing included, with a header showing the time and whether the heat, AC or fan is running. On an iPad or phone, tap **Save video** when it's ready to open the share sheet. Browsers that can't encode MP4 directly record it in real time instead.

While you're looking at the past, the header shows the time you picked. Click it to change it, or click its ✕ (or **Back to live** in the picker) to return to live readings. Zooming works the same way, with markers at clock times instead of minutes ago. Times follow the **Time format** in your Home Assistant profile (12 hour, 24 hour, or your language's or device's default).

![A 10-hour range overnight](images/history.png)

**Compare with earlier** is at the bottom of the picker. Pick 1, 2, 3 or 7 days, and the chart adds a ghost for each room: a hollow dot where it was that many days earlier, its trail dashed behind it, and a dotted link to where it is now. It works live, for a moment, or for a range. For example, open last night's range and compare it with 1 day earlier to see whether a change made a difference. The table shows how far each reading has moved since then, in small print next to it. The header shows "vs −1 day" while comparing; click its ✕ to stop.

### Heating and idle rates

When you look at a range in which the heat or AC ran, the table adds two columns. Both are in degrees per hour:

- **Heating** (or **Cooling**) is how fast the room warms while the system runs. In small print, it's compared with the thermostat's own spot: a room at 2.0× warms twice as fast as the thermostat, so it gains about twice as much heat every cycle and overshoots. Partly closing that room's registers should bring it toward 1×.
- **Idle** is how fast the room drifts while the system and fan are off. In winter it's how quickly the room loses heat.
- **Fan** appears when the fan ran on its own, for example on a circulation schedule. The fan moves air between rooms, so warm rooms cool and cool rooms warm while it runs. Keeping it apart from idle keeps the idle rate an honest measure of heat loss.

Click a header to sort by it. Zoom in on a room for a summary line with its rates, how many minutes after the system starts it begins to respond, how long the system ran, and (with `outdoor` set) its idle rate per 10° of indoor–outdoor difference. In the overview, the line gives the thermostat's own rates.

How they're worked out:

- Each room is given a response delay, so the minutes just after the system starts count as idle and the minutes just after it stops count as running. The delay is the one, from 0 to 20 minutes, that best separates the two rates.
- Minutes right around each start and stop are skipped, because thermostats report their state every few minutes.
- With readings in 0.1° steps every few minutes, expect the rates to be within about 20%. That's plenty for comparing rooms, or the same room before and after a change.

History comes from Home Assistant's recorder, so you can look back as far as it keeps data (10 days by default).

## Install

### By hand

1. Copy `climate-matrix-card.js` into the `www` folder inside your Home Assistant config folder (`/config/www/`). Create `www` if it isn't there, then restart Home Assistant.
2. Go to **Settings → Dashboards → ⋮ → Resources**. If you don't see Resources, turn on **Advanced mode** in your user profile.
3. Choose **Add resource**, enter the URL below, and pick **JavaScript module**:

   ```
   /local/climate-matrix-card.js?v=1
   ```

4. Refresh your browser.

### With HACS

This works if the repository is hosted publicly on GitHub.

1. In HACS, open **⋮ → Custom repositories**.
2. Paste this repository's URL and choose the type **Dashboard**.
3. Find **Climate Matrix Card** in HACS, download it, and refresh your browser.

## Add it to a dashboard

Edit your dashboard, choose **Add card**, and search for **Climate Matrix**. It starts with up to six devices that report both temperature and humidity. If it finds none, or you want different rooms, edit the YAML:

```yaml
type: custom:climate-matrix-card
title: Climate Matrix
rooms:
  - name: Living Room
    temperature: sensor.living_room_temperature
    humidity: sensor.living_room_humidity
    color: '#81d4fa'
  - name: Bedroom
    temperature: sensor.bedroom_temperature
    humidity: sensor.bedroom_humidity
    color: '#4d9fe8'
  - name: Crawlspace
    temperature: sensor.crawlspace_temperature
    humidity: sensor.crawlspace_humidity
    table_only: true
  - name: Outside
    temperature: sensor.outdoor_temperature
    humidity: sensor.outdoor_humidity
    table_only: true
```

Replace the sensor names with your own. You can find them under **Developer tools → States**.

## Options

### Card

| Option | Default | What it does |
| --- | --- | --- |
| `rooms` | *required* | The list of rooms, described below |
| `title` | `Climate matrix` | Heading at the top of the card. Leave it empty (`title:` or `title: ''`) for no heading. |
| `unit` | from Home Assistant | `F` or `C`, to show a different unit from the one Home Assistant uses |
| `zone` | see below | Comfort zone: low and high temperature (`t`) and humidity (`h`) |
| `zone_color` | `'#9b5cff'` | Color of the comfort zone |
| `highlight_color` | `'#c2a36b'` | Color of table rows outside the comfort zone |
| `thermostat` | none | A `climate` entity whose setpoints to show: red for heat and blue for cool. A line is solid while that system is running, and dashed while it's idle. Trails glow red while the heat was running, blue while the AC was, and gray while only the fan was, so you can see how each room responds to a cycle. The table also gets a Δ column: each room's temperature minus the thermostat's reading, in the heat or cool color when it's 2 °F (1 °C) or more. |
| `outdoor` | none | An outdoor temperature sensor. With it, idle rates also show per 10° of indoor–outdoor difference, so nights with different weather compare fairly. |
| `heat_color` | `'#e5534b'` | Color of the heat setpoint line and the trail glow while heating |
| `cool_color` | `'#4a90e2'` | Color of the cool setpoint line and the trail glow while cooling |
| `fan_color` | `'#9e9e9e'` | Color of the trail glow while only the fan runs |
| `table` | `true` | Set to `false` to show only the chart, for dashboards where the table takes up too much room. `table_only` rooms then don't appear at all. |
| `dew_lines` | `true` | Set to `false` to hide the dew point curves on the chart |
| `groups` | none | Named sets of rooms to pick from the filter menu in one tap, by room name. See [Showing only some rooms](#showing-only-some-rooms). |
| `playback_speed` | `1` | How fast a range plays back, and how long its exported video runs. At `1` a range plays at about a second per hour, between 8 and 30 seconds in all. `0.5` plays at half speed (twice as long) and `2` at double speed |
| `trail` | `on` | Each room's trail of recent readings: `on`, `off`, or `hover` to show it only while you hover over the room. Trails come from Home Assistant's history. A zoomed-in room always shows its trail. |
| `trail_minutes` | `60` | Length of the trails, in minutes, including when zoomed in |
| `t_min`, `t_max` | automatic | Fixed limits for the temperature axis |
| `h_min`, `h_max` | automatic | Fixed limits for the humidity axis |

The comfort zone defaults to 40–60% humidity and 68–76 °F, or 20–24 °C in Celsius.

Give `zone`, `t_min` and `t_max` in the unit the card shows. Sensors that report in the other unit are converted for you.

### Each room

| Option | Default | What it does |
| --- | --- | --- |
| `name` | *required* | Name shown on the chart and in the table |
| `temperature` | *required* | Temperature sensor. Use a different one for each room. |
| `humidity` | *required* | Humidity sensor |
| `color` | theme color | Color of the dot and label |
| `table_only` | `false` | Show this room in the table but not on the chart, and never highlight it. Clicking its row still zooms the chart to it. Use it for spaces outside the comfort zone's purpose, such as a crawlspace, attic or outdoors. |

Put quotes around hex colors, because YAML treats an unquoted `#` as a comment. Theme colors such as `var(--warning-color)` work too.

Example with a custom comfort zone and colors:

```yaml
type: custom:climate-matrix-card
zone:
  t: [66, 74]   # °F; in Celsius, something like [19, 23]
  h: [35, 55]
zone_color: '#4caf87'
thermostat: climate.my_thermostat
highlight_color: var(--warning-color)
rooms:
  # ...
```

## Showing only some rooms

Click the filter button in the top corner to pick which rooms the card shows. Rooms you uncheck leave both the chart and the table, and the chart's axes refit to the rooms that are left. The header then shows what you picked: a group's name, a room's name, or something like "3 of 12 rooms". Click its ✕ to show every room again.

The filter is saved in the browser, so each device keeps its own. A wall tablet can show just the bedrooms while your desktop shows the whole house.

To switch between sets of rooms in one tap, define them as `groups`, using the rooms' names:

```yaml
groups:
  Bedrooms: [Master Bedroom, Bedroom 1, Bedroom 2]
  Living areas: [Living Room, Living Room Far, Kitchen]
  Outside the house: [Crawlspace, Workshop, Patio]
```

Each group appears as a button at the top of the filter menu, along with **All**.

## Reading the table

Highlighted rows are indoor rooms whose temperature or humidity is outside your comfort zone.

**Relative humidity (RH)** is how full the air is compared with the most it could hold at that temperature. Warm air can hold more, so RH drops as a room heats up even if the amount of water stays the same.

**Dew point** is the temperature at which the air's moisture starts to condense. It depends on how much water is actually in the air, so you can compare it between rooms at different temperatures:

- **Similar dew points, different RH:** the rooms hold about the same moisture, and temperature explains the difference. For example, 69.8 °F at 44% and 67.4 °F at 48% both have a dew point of about 47 °F. If the cooler room is outside your comfort zone, it needs heat, not a dehumidifier.
- **One room several degrees higher:** something may be adding moisture, such as a shower, cooking, drying laundry, a damp crawlspace or a leak.
- **One room several degrees lower:** it may be getting drier outdoor air, or have a dehumidifier running.

**On the chart,** the faint curves join every temperature and humidity with the same dew point, labeled at the top or left edge. Rooms on or near the same curve hold about the same moisture, wherever they sit. A room well above the others' curve has extra moisture, and one well below has less. The 60 °F (15.6 °C) curve, where air starts to feel muggy, is dashed red.

As a rough guide to how it feels:

| Dew point | Feel |
| --- | --- |
| Below 35 °F (2 °C) | Dry |
| 35–55 °F (2–13 °C) | Comfortable |
| 55–60 °F (13–16 °C) | Starting to feel humid |
| Above 60 °F (16 °C) | Muggy, shown in red |

Water condenses on any surface colder than the dew point. If your windows are wet inside, the glass is below the room's dew point.

## Troubleshooting

**"Custom element doesn't exist: climate-matrix-card"**: the file isn't loading. Open `http://<your-home-assistant>:8123/local/climate-matrix-card.js`. If you don't see code, check that the file is in `/config/www/`. If you do, check the resource URL and that its type is JavaScript module.

**A room is missing:** one of its sensors is unavailable or its name is misspelled. The card skips rooms without both readings.

**A room is in the table but not on the chart:** either it has `table_only: true`, or its reading is outside a limit you set with `t_min`, `t_max`, `h_min` or `h_max`.

**An update isn't showing up:** your browser is using the old file. If you installed by hand, raise the number at the end of the resource URL (`?v=2`) and refresh. If that doesn't work, clear the browser's site data for Home Assistant, or in the phone app use **Settings → Companion app → Debugging → Reset frontend cache**.

## License

[MIT](LICENSE)
