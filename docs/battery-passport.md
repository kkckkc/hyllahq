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
- [ ] Compare the restricted attributes with the official text of Annex XIII, points 2 to 4: they were written from
      secondary sources, as EUR-Lex could not be read
- [ ] Check in Article 77(2), point (b), that authorities and notified bodies see point 2 as well as point 3; secondary
      sources disagree
- [ ] Compare who sees what with the act under Article 77(9) once it is adopted
- [ ] Read Article 77(10) in the official text: whether registration applies from 18 February 2027 like the passport, and
      who has to register. No separate date was found
- [ ] Register one battery in the test environment of the EU registry. HyllaHQ has only been tried against a fake one
      made from the published specification
- [ ] Confirm the product group code that is sent for industrial batteries; it was inferred from the schemas
- [ ] Confirm which acts under Article 7 are adopted, and whether carbon footprint has to be required

## Attributes

"Required" counts towards completeness; "optional" can be filled in and is published, but is not asked for.

| Annex XIII | Attribute                                              | Code                                      | Type         | Electric vehicle | Light means of transport | Industrial > 2 kWh |
| ---------- | ------------------------------------------------------ | ----------------------------------------- | ------------ | ---------------- | ------------------------ | ------------------ |
| 1(a)       | Manufacturer                                           | `battery_manufacturer`                    | text         | required         | required                 | required           |
| 1(a)       | Manufacturer address                                   | `battery_manufacturer_address`            | text         | required         | required                 | required           |
| 1(a)       | Manufacturer website                                   | `battery_manufacturer_website`            | text         | optional         | optional                 | optional           |
| 1(a)       | Manufacturer email                                     | `battery_manufacturer_email`              | text         | optional         | optional                 | optional           |
| 1(a)       | Battery category                                       | `battery_category`                        | select       | required         | required                 | required           |
| 1(a)       | Battery model identifier                               | `battery_model_identifier`                | text         | required         | required                 | required           |
| 1(a)       | Place of manufacture \*                                | `battery_place_of_manufacture`            | text         | required         | required                 | required           |
| 1(a)       | Country of manufacture (two letters) \*                | `battery_country_of_manufacture`          | text         | required         | required                 | required           |
| 1(a)       | Date of manufacture \*                                 | `battery_date_of_manufacture`             | date         | optional         | optional                 | optional           |
| 1(a)       | Battery weight                                         | `battery_weight`                          | measurement  | required         | required                 | required           |
| 1(a)       | Usable extinguishing agent                             | `battery_extinguishing_agent`             | text         | required         | required                 | required           |
| 1(b)       | Battery chemistry                                      | `battery_chemistry`                       | multi-select | required         | required                 | required           |
| 1(b)       | Other battery chemistry                                | `battery_other_chemistry`                 | text         | optional         | optional                 | optional           |
| 1(b)       | Hazardous substances                                   | `battery_hazardous_substances`            | table        | required         | required                 | required           |
| 1(b)       | Critical raw materials                                 | `battery_critical_raw_materials`          | table        | required         | required                 | required           |
| 1(c)       | Carbon footprint (kg CO2e/kWh)                         | `battery_carbon_footprint`                | number       | optional         | optional                 | optional           |
| 1(c)       | Carbon footprint performance class                     | `battery_carbon_footprint_class`          | text         | optional         | optional                 | optional           |
| 1(c)       | Carbon footprint study                                 | `battery_carbon_footprint_study`          | text         | optional         | optional                 | optional           |
| 1(d)       | Due diligence report                                   | `battery_due_diligence_report`            | text         | optional         | optional                 | optional           |
| 1(e)       | Recycled content                                       | `battery_recycled_content`                | table        | optional         | optional                 | optional           |
| 1(f)       | Renewable content (%)                                  | `battery_renewable_content`               | number       | required         | required                 | required           |
| 1(g)       | Rated capacity (Ah)                                    | `battery_rated_capacity`                  | number       | required         | required                 | required           |
| 1(h)       | Minimum voltage (V)                                    | `battery_minimum_voltage`                 | number       | required         | required                 | required           |
| 1(h)       | Nominal voltage (V)                                    | `battery_nominal_voltage`                 | number       | required         | required                 | required           |
| 1(h)       | Maximum voltage (V)                                    | `battery_maximum_voltage`                 | number       | required         | required                 | required           |
| 1(h)       | Voltage temperature range                              | `battery_voltage_temperature_range`       | text         | optional         | optional                 | optional           |
| 1(i)       | Original power capability (W)                          | `battery_original_power`                  | number       | required         | required                 | required           |
| 1(i)       | Power limits                                           | `battery_power_limits`                    | table        | required         | required                 | required           |
| 1(i)       | Power temperature range                                | `battery_power_temperature_range`         | text         | optional         | optional                 | optional           |
| 1(j)       | Expected lifetime (cycles)                             | `battery_expected_lifetime_cycles`        | number       | required         | required                 | required           |
| 1(j)       | Lifetime reference test                                | `battery_lifetime_reference_test`         | text         | required         | required                 | required           |
| 1(k)       | Capacity threshold for exhaustion (%)                  | `battery_exhaustion_threshold`            | number       | required         | –                        | –                  |
| 1(l)       | Lowest temperature when not in use                     | `battery_idle_temperature_min`            | measurement  | required         | required                 | required           |
| 1(l)       | Highest temperature when not in use                    | `battery_idle_temperature_max`            | measurement  | required         | required                 | required           |
| 1(l)       | Reference test for temperatures when not in use        | `battery_idle_temperature_reference_test` | text         | required         | required                 | required           |
| 1(m)       | Commercial warranty period (months)                    | `battery_warranty_period`                 | number       | required         | required                 | required           |
| 1(n)       | Initial round-trip energy efficiency (%)               | `battery_initial_efficiency`              | number       | required         | required                 | required           |
| 1(n)       | Round-trip energy efficiency at 50 % of cycle life (%) | `battery_half_life_efficiency`            | number       | required         | required                 | required           |
| 1(o)       | Internal cell resistance (Ω)                           | `battery_cell_resistance`                 | number       | required         | required                 | required           |
| 1(o)       | Internal pack resistance (Ω)                           | `battery_pack_resistance`                 | number       | required         | required                 | required           |
| 1(p)       | C-rate of the cycle-life test, charging (1/h)          | `battery_cycle_life_c_rate`               | number       | required         | required                 | required           |
| 1(p)       | C-rate of the cycle-life test, discharging (1/h)       | `battery_cycle_life_discharge_c_rate`     | number       | optional         | optional                 | optional           |
| 1(q)       | Marking information                                    | `battery_marking`                         | multi-select | required         | required                 | required           |
| 1(r)       | EU declaration of conformity                           | `battery_declaration_of_conformity`       | table        | required         | required                 | required           |
| 1(s)       | Waste prevention and management information            | `battery_waste_information`               | text         | required         | required                 | required           |

Channels made from an earlier version of the template keep their attributes and are not converted. Several types have
changed, so such a channel cannot be registered in the EU registry until it is made again; the template refuses to
reuse an attribute that has another type.

\* A battery or its batch can have its own value, see [Individual batteries](#individual-batteries).

Point 1(a) refers to the label information of Annex VI, Part A. Capacity, chemistry, hazardous substances and critical
raw materials are part of it too, and are listed under their own points.

## Individual batteries

The regulation asks for a passport per battery, while a record is a battery model. Each battery is a serial item of
its model (see "Batches and serial items" in [api.md](api.md)), added through `POST …/lots/bulk`, and the template
turns passports of serial items on for the channel. The passport of a battery shows, for each attribute, the value of
the battery, else of its batch, else of the model. Nothing is copied, so a correction of the model shows on all its
batteries.

- **Own values:** batches and serial items carry the group "Battery passport (individual batteries)", with the date,
  place and country of manufacture. To let them have more, add attributes to that group.
- **Unique identifier and QR code:** a GS1 Digital Link of the GTIN and serial number, or the address of the battery's
  passport page when there cannot be one. Fill in the GTIN on the record itself, and use it on one record only, before
  printing: the QR codes made until then hold the address of the page. Both kinds keep working.
- **In volume:** `GET …/channels/{channel}/passport/records/{record}/items` pages through the links for a label system.
- **What takes passports down:** archiving or deleting the battery or its model, merging the model into another record,
  and turning passports of serial items or public pages off.
- **Restricted data:** an access code for the model opens the restricted data on its batteries too, except point 4,
  see [What is not covered](#what-is-not-covered).

## Registration in the EU registry

Article 77(10) asks for the unique identifier of each battery passport to be registered in the
[EU registry](https://registry.product-passport.ec.europa.eu). Each battery (serial item)
is registered by itself: the registry does not accept battery models.

### Before you start

- The channel publishes public passports for every serial item.
- `PUBLIC_APP_URL` is the public `https` address of the installation. The registry opens each passport there.
- `AI_ENCRYPTION_KEY` is set. It encrypts the private key of the connection.
- The job server runs.
- Your organisation is verified in the portal of the registry. The test environment has a portal of its own.

### Connect

1. Open Passport, EU registry on the channel. Choose the environment, enter the registering company and save.
2. Copy the public key. In the portal, create a service account with the role "Register DPPs" and add the key to it.
3. Enter the client ID the portal gives you, save, and test the connection.

The registry accepts a key for at most two years and two keys at a time. "New key" makes the next one, and the old one
stays in use until a test with the new one succeeds.

### Register

Register all batteries of the channel there, or those of one record under "Individual items" on the record.
"Register new batteries automatically" is off from the start and only takes batteries added after it was turned on.

| Status     | Meaning                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Waiting    | To be checked and sent                                                                            |
| Sent       | The registry has it and has not answered yet                                                      |
| Registered | Done, with the registration ID of the registry                                                    |
| Not ready  | Data is missing or does not fit the EU format. It was not sent, and is looked at again once a day |
| Refused    | The registry refused it, with its reason. Correct the data and register the battery again         |

- **It cannot be undone.** The registry has no way to delete a registration. A channel with registrations in production
  can therefore not be deleted.
- **The identifier is fixed once it is sent.** Fill in GTINs first: a GTIN that is added later changes the QR code, but
  not the registered identifier. Keep the old address working.
- A battery is registered once per workspace and environment, also when two channels publish it.
- **Corrections are not sent yet**, see [What is not covered](#what-is-not-covered).

### The passport in the EU format

`/api/public/passport/{workspace}/{channel}/{record}/items/{item}/eu` gives the passport as the Commission's JSON
(semantics 2.0.0). On channels that are set up for the registry, the QR code and the page address give a browser the
page, and anything that does not ask for HTML this JSON. The schemas are in
`packages/server/src/domain/passports/euBattery/schemas`, and the mapping is `buildEuBattery.ts` beside them. Each
passport is checked against them before it is sent.

- Texts are sent in each language of the channel.
- Restricted data is never part of it.
- The EU format has no fields for carbon footprint, due diligence and recycled content. These, and the free text
  temperature ranges of 1(h) and 1(i), are on the passport page only.
- The declaration of conformity needs the SHA-256 checksum of the file: `shasum -a 256 file.pdf` gives it.

The findings are from the registry's API guide 1.1 and OpenAPI description 2.0.0 of December 2026. The registry does
not check the content of passports in its test environment yet, so a success there does not prove the content right.
`EU_REGISTRY_URL` replaces the host of the registry, for tests.

## Restricted attributes

Added when "Add data with restricted access" is chosen, in the attribute group `battery_passport_restricted`. They are
never on the public page or in its data.

| Annex XIII | Attribute                         | Code                           | Type   | All categories |
| ---------- | --------------------------------- | ------------------------------ | ------ | -------------- |
| 2(a)       | Detailed composition              | `battery_detailed_composition` | table  | required       |
| 2(b)       | Part numbers of components        | `battery_spare_part_numbers`   | table  | required       |
| 2(b)       | Sources of spare parts            | `battery_spare_part_sources`   | table  | required       |
| 2(c)       | Exploded diagrams                 | `battery_exploded_diagrams`    | text   | required       |
| 2(c)       | Disassembly sequence              | `battery_disassembly_sequence` | text   | required       |
| 2(c)       | Fastening techniques              | `battery_fastenings`           | table  | required       |
| 2(c)       | Tools for disassembly             | `battery_disassembly_tools`    | text   | required       |
| 2(c)       | Warnings of damage                | `battery_damage_warnings`      | text   | required       |
| 2(c)       | Number of cells                   | `battery_cell_count`           | number | required       |
| 2(c)       | Layout of cells                   | `battery_cell_layout`          | text   | required       |
| 2(d)       | Safety measures                   | `battery_safety_measures`      | text   | required       |
| 3          | Results of test reports           | `battery_test_reports`         | table  | required       |
| 4          | Performance and durability values | `battery_performance_values`   | table  | optional       |
| 4          | State of health (%)               | `battery_state_of_health`      | number | optional       |
| 4          | Battery status                    | `battery_status`               | select | optional       |
| 4          | Charging and discharging cycles   | `battery_charging_cycles`      | number | optional       |
| 4          | Negative events                   | `battery_negative_events`      | table  | optional       |
| 4          | Operating conditions              | `battery_operating_conditions` | table  | optional       |

Point 4 is about one battery, so it is optional: a record is normally a battery model. It is not on the passport of an
individual battery yet, see [What is not covered](#what-is-not-covered).

## Who sees the restricted data

The act that decides this, under Article 77(9), was not adopted on 24 December 2026. The table follows the
[Commission's draft](https://members.wto.org/crnattachments/2026/TBT/EEC/26_05561_00_e.pdf) (WTO notification
G/TBT/N/EU/1248). It is kept in `packages/api-types/src/passportAccess.ts`; a change there also applies to the access
codes already given out.

| Kind of reader                                                      | Annex XIII             | Source                           |
| ------------------------------------------------------------------- | ---------------------- | -------------------------------- |
| Repairers, remanufacturers, repurposers                             | 2(a), 2(b), 2(c), 2(d) | Draft Article 1(1) to (3)        |
| Waste treatment operators, recyclers, training centres              | 2(a), 2(c), 2(d)       | Draft Article 1(1) and (3)       |
| Treatment facilities for end-of-life vehicles and electronic waste  | 2(d)                   | Draft Article 1(3)               |
| Purchaser of the battery                                            | 2(b), 2(d), 4          | Draft Article 1(2) to (4)        |
| Third party acting for the purchaser                                | 4                      | Draft Article 1(4)               |
| Notified bodies, market surveillance authorities and the Commission | 2(a) to 2(d), 3        | Article 77(2)(b), to be verified |

Give a reader an access code under Passport, Access codes. It is shown once, expires, can be limited to records and can
be revoked. For a purchaser, or who acts for one, the records have to be named. The reader enters the code on the
passport page, or sends it as `Authorization: Bearer <code>` to the passport data. Codes work while the public pages
are on.

- Check who a reader is before giving them a code: HyllaHQ does not.
- A file behind a link, such as a test report, is only as protected as the place it is kept.
- Exports and deliveries of the channel hold all that it maps, also the restricted data. Do not deliver a passport
  channel to an open feed.
- The draft also limits what readers may do with the data (Article 2). HyllaHQ does not enforce that.

Who sees an attribute is set per attribute mapping of the channel. For a battery passport made before this, create a new
channel from the template, or add the attributes and mappings by hand.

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

- Data about one battery, Annex XIII, point 4, on the passport of that battery. Access codes name records, not
  batteries, so such a code cannot tell the battery its reader bought from others of the same model. The passport of a
  battery therefore leaves point 4 out for every reader.
- Sending corrections to the EU registry when a registered passport changes. HyllaHQ shows the new data at the
  registered address, but does not tell the registry.
- Registering passports of other products than batteries.
