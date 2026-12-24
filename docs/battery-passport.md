# Battery passport template

"New battery passport" on the channels page creates a passport channel for the batteries that need a battery
passport from 18 February 2027 under Article 77 of
[Regulation (EU) 2023/1542](https://eur-lex.europa.eu/eli/reg/2023/1542/oj/eng). It adds the attributes below, a
family per battery category with its requirements, and the field names of the passport. The field is the attribute
code without `battery_`. The template itself is `packages/server/src/domain/passports/batteryTemplate.ts`; change
this page with it.

## Status of the check against the regulation

**Not yet signed off for release.** On 23 December 2026 the content was compared with a paraphrase of the consolidated
text of 11 November 2026 (CELEX 02023R1542-20261111), not with its exact wording. Before release:

- [ ] Compare the table with the official text of Annex XIII, point 1, and Annex VI, Part A
- [ ] Compare the dates below with Articles 7, 8, 48, 74 and 77
- [ ] Confirm which acts under Article 7 are adopted, and whether carbon footprint has to be required

## Attributes

"Required" counts towards completeness; "optional" can be filled in and is published, but is not asked for.

| Annex XIII | Attribute                                              | Code                                      | Type        | Electric vehicle | Light means of transport | Industrial > 2 kWh |
| ---------- | ------------------------------------------------------ | ----------------------------------------- | ----------- | ---------------- | ------------------------ | ------------------ |
| 1(a)       | Manufacturer                                           | `battery_manufacturer`                    | text        | required         | required                 | required           |
| 1(a)       | Battery category                                       | `battery_category`                        | select      | required         | required                 | required           |
| 1(a)       | Battery model identifier                               | `battery_model_identifier`                | text        | required         | required                 | required           |
| 1(a)       | Place of manufacture \*                                | `battery_place_of_manufacture`            | text        | required         | required                 | required           |
| 1(a)       | Date of manufacture \*                                 | `battery_date_of_manufacture`             | date        | optional         | optional                 | optional           |
| 1(a)       | Battery weight                                         | `battery_weight`                          | measurement | required         | required                 | required           |
| 1(a)       | Usable extinguishing agent                             | `battery_extinguishing_agent`             | text        | required         | required                 | required           |
| 1(b)       | Battery chemistry                                      | `battery_chemistry`                       | text        | required         | required                 | required           |
| 1(b)       | Hazardous substances                                   | `battery_hazardous_substances`            | table       | required         | required                 | required           |
| 1(b)       | Critical raw materials                                 | `battery_critical_raw_materials`          | table       | required         | required                 | required           |
| 1(c)       | Carbon footprint (kg CO2e/kWh)                         | `battery_carbon_footprint`                | number      | optional         | optional                 | optional           |
| 1(c)       | Carbon footprint performance class                     | `battery_carbon_footprint_class`          | text        | optional         | optional                 | optional           |
| 1(c)       | Carbon footprint study                                 | `battery_carbon_footprint_study`          | text        | optional         | optional                 | optional           |
| 1(d)       | Due diligence report                                   | `battery_due_diligence_report`            | text        | optional         | optional                 | optional           |
| 1(e)       | Recycled content                                       | `battery_recycled_content`                | table       | optional         | optional                 | optional           |
| 1(f)       | Renewable content (%)                                  | `battery_renewable_content`               | number      | required         | required                 | required           |
| 1(g)       | Rated capacity (Ah)                                    | `battery_rated_capacity`                  | number      | required         | required                 | required           |
| 1(h)       | Minimum voltage (V)                                    | `battery_minimum_voltage`                 | number      | required         | required                 | required           |
| 1(h)       | Nominal voltage (V)                                    | `battery_nominal_voltage`                 | number      | required         | required                 | required           |
| 1(h)       | Maximum voltage (V)                                    | `battery_maximum_voltage`                 | number      | required         | required                 | required           |
| 1(h)       | Voltage temperature range                              | `battery_voltage_temperature_range`       | text        | optional         | optional                 | optional           |
| 1(i)       | Original power capability (W)                          | `battery_original_power`                  | number      | required         | required                 | required           |
| 1(i)       | Power limits                                           | `battery_power_limits`                    | text        | required         | required                 | required           |
| 1(i)       | Power temperature range                                | `battery_power_temperature_range`         | text        | optional         | optional                 | optional           |
| 1(j)       | Expected lifetime (cycles)                             | `battery_expected_lifetime_cycles`        | number      | required         | required                 | required           |
| 1(j)       | Lifetime reference test                                | `battery_lifetime_reference_test`         | text        | required         | required                 | required           |
| 1(k)       | Capacity threshold for exhaustion (%)                  | `battery_exhaustion_threshold`            | number      | required         | –                        | –                  |
| 1(l)       | Lowest temperature when not in use                     | `battery_idle_temperature_min`            | measurement | required         | required                 | required           |
| 1(l)       | Highest temperature when not in use                    | `battery_idle_temperature_max`            | measurement | required         | required                 | required           |
| 1(l)       | Reference test for temperatures when not in use        | `battery_idle_temperature_reference_test` | text        | required         | required                 | required           |
| 1(m)       | Commercial warranty period                             | `battery_warranty_period`                 | text        | required         | required                 | required           |
| 1(n)       | Initial round-trip energy efficiency (%)               | `battery_initial_efficiency`              | number      | required         | required                 | required           |
| 1(n)       | Round-trip energy efficiency at 50 % of cycle life (%) | `battery_half_life_efficiency`            | number      | required         | required                 | required           |
| 1(o)       | Internal cell resistance (Ω)                           | `battery_cell_resistance`                 | number      | required         | required                 | required           |
| 1(o)       | Internal pack resistance (Ω)                           | `battery_pack_resistance`                 | number      | required         | required                 | required           |
| 1(p)       | C-rate of the cycle-life test                          | `battery_cycle_life_c_rate`               | text        | required         | required                 | required           |
| 1(q)       | Marking information                                    | `battery_marking`                         | text        | required         | required                 | required           |
| 1(r)       | EU declaration of conformity                           | `battery_declaration_of_conformity`       | text        | required         | required                 | required           |
| 1(s)       | Waste prevention and management information            | `battery_waste_information`               | text        | required         | required                 | required           |

\* A battery or its batch can have its own value, see [Individual batteries](#individual-batteries).

Point 1(a) refers to the label information of Annex VI, Part A. Capacity, chemistry, hazardous substances and critical
raw materials are part of it too, and are listed under their own points.

## Individual batteries

The regulation asks for a passport per battery, while a record is a battery model. Each battery is a serial item of
its model (see "Batches and serial items" in [api.md](api.md)), added through `POST …/lots/bulk`, and the template
turns passports of serial items on for the channel. The passport of a battery shows, for each attribute, the value of
the battery, else of its batch, else of the model. Nothing is copied, so a correction of the model shows on all its
batteries.

- **Own values:** batches and serial items carry the group "Battery passport (individual batteries)", with the date
  and place of manufacture. To let them have more, add attributes to that group.
- **Unique identifier and QR code:** a GS1 Digital Link of the GTIN and serial number, or the address of the battery's
  passport page when there cannot be one. Fill in the GTIN on the record itself, and use it on one record only, before
  printing: the QR codes made until then hold the address of the page. Both kinds keep working.
- **In volume:** `GET …/channels/{channel}/passport/records/{record}/items` pages through the links for a label system.
- **What takes passports down:** archiving or deleting the battery or its model, merging the model into another record,
  and turning passports of serial items or public pages off.

## Why some are optional

- **Date of manufacture:** it belongs to the battery or its batch, so the model is complete without it. HyllaHQ does
  not report batteries that lack it.
- **Carbon footprint, 1(c):** applies per category, and only after the Commission's acts under Article 7. No adopted
  act was found on 23 December 2026.
- **Due diligence report, 1(d):** the obligations apply from 18 August 2027
  ([Regulation (EU) 2025/1561](https://eur-lex.europa.eu/eli/reg/2025/1561/oj)).
- **Recycled content, 1(e):** documentation applies from 18 August 2028, and from 18 August 2033 for light means of
  transport batteries, or later if the Commission's method is late.
- **Temperature ranges, 1(h) and 1(i):** only "when relevant".

Requirements do not change by themselves on these dates: mark the attributes as required for the channel on the
families when they apply.

## What is not covered

Using the template does not by itself make a passport compliant:

- Annex XIII, points 2 to 4: data for authorities and for persons with a legitimate interest. Passport pages have no
  access levels, so never map such data to a public passport channel.
- Registering the unique identifier in the EU registry (Article 77(10)).
