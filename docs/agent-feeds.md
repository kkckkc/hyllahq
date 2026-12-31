# Feeds for AI shopping agents

A delivery target can push a channel's products to AI shopping agents, as a file in the format the
agent's platform takes.

## Protocols and versions

Neither publisher states a version number for these documents, so the date they were read stands in
for one. Check them again before onboarding a merchant.

| Protocol                                                                                                                                | Read       | Delivery format                                  |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------ |
| [OpenAI commerce file upload, Products schema](https://developers.openai.com/commerce/specs/file-upload/products) (stable)              | 2026-12-17 | OpenAI product feed (`openai_jsonl`)             |
| [Google Universal Commerce Protocol, Merchant Center guide](https://developers.google.com/merchant/ucp/guides/overview/merchant-center) | 2026-12-17 | Google Shopping (`google_xml`), extra attributes |

Not covered: pushing products through a feed API, the checkout APIs of either protocol, and feeds
that hold only what changed.

## OpenAI product feed

A target of the format `openai_jsonl` writes one JSON object per product or variant, as UTF-8 JSON
Lines, to a file named after the channel and locale, such as `web-en.jsonl`.

### Values

Values are taken from the fields of the channel export that have the schema's names (`title`,
`description`, `url`, `brand`, `price` and so on), or from the target's layout, whose columns must
have those names. `variant_dict`, `dimensions` and `ads_metadata` can be filled key by key with
dotted names, such as `variant_dict.Color`.

These are filled in when nothing else is: `item_id` (the record id), `group_id`,
`listing_has_variations` and `variant_dict` (from the variant axes: the attribute's label and the
value as the channel reads it), `image_url` and `additional_image_urls` (the channel's public image
links) and `product_category` (the category path in the channel's imported taxonomy).

Prices are written as `79.99 USD`, `preorder` as `pre_order`, and a measurement in `weight`,
`length`, `width` or `height` as the number with its unit in `item_weight_unit` or
`dimensions_unit`. `target_countries` can be written as `US,CA`.

`seller_name`, `target_countries` and `store_country` are required and are seldom attributes. The
page of the target lists them as missing, and nothing is delivered, until they have a source. Give them as fixed texts in the layout:

| Column             | Source                  |
| ------------------ | ----------------------- |
| `title`            | the exported field      |
| `description`      | the exported field      |
| `url`              | the exported field      |
| `brand`            | the exported field      |
| `availability`     | the exported field      |
| `price`            | the exported field      |
| `seller_name`      | text, your store's name |
| `target_countries` | text, `US`              |
| `store_country`    | text, `US`              |

Ids, variant fields, images and the category are still filled in with a layout. Through the API, a field is only
sent when the layout lists it.

### What is held back

A record is left out and reported, also in a release's pre-check, when a required field is missing
(`seller_privacy_policy` and `seller_tos` are required with `is_eligible_checkout`), a value is not
one the field takes, a price, link or GTIN is malformed, `sale_price` is not below `price` in the
same currency, or two records have the same `item_id`. The lengths OpenAI suggests for titles and
descriptions are not enforced.

### Sending it

Choose the delivery method SFTP and enter the host, directory and user name from OpenAI's merchant
portal. The target also needs the SHA-256 fingerprint of the server's host key, which
`ssh-keyscan -p <port> <host> | ssh-keygen -lf -` prints; compare it with what OpenAI gives you. The
S3, HTTP and file methods work too.

Every file is a full snapshot. A record that is archived is taken out by sending the file again
without it. A release updates its own products in the file and leaves the others as they were released
before. Rolling a release back sends the file
again with what it held before; `price`, `sale_price` and `availability` stay as they are.

For frequent refresh, give the target a schedule; the shortest interval is 5 minutes. Each run
builds and sends the whole feed.

### Open points

OpenAI's pages do not state these. Confirm them when onboarding:

- the accepted file formats as a complete list, and whether compression is wanted
- the file name it expects, and any limit on size
- what happens to a product that is missing from a later snapshot

## Google Universal Commerce Protocol

These attributes are added to the [Google Shopping feed](channels.md#google-shopping-feed). Give
them by these names, or as dotted names in a layout.

| Attribute                                                                  | How to give it                                                                                |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `native_commerce`                                                          | A boolean, which means `checkout_eligibility`; `native_commerce.cart_eligibility` in a layout |
| `variant_option`                                                           | Filled in from the variant axes                                                               |
| `consumer_notice`                                                          | A table with the columns `notice_type` and `notice_message`                                   |
| `question_and_answer`                                                      | A table with the columns `question` and `answer`                                              |
| `related_product`                                                          | A table with the columns `relationship_type`, `identifier_type` and `identifier`              |
| `document_link`, `popularity_rank`, `item_group_title`, `merchant_item_id` | Values                                                                                        |

Records that break Google's limits on these are held back and reported.

Google recommends a supplemental data source for these attributes, so that a mistake cannot affect
the main product data. To do that, make a second target whose layout has `id` and the agent
attributes, but note that it is checked like any Shopping feed, so it also needs the required
attributes. Google's guide names the parts of `consumer_notice` as above, while one of its help
pages writes `consumer_notice_type` and `consumer_notice_message`; check which your account takes.

## Google Merchant API

A delivery target with the method and format Google Merchant API puts the products of a channel in a
Merchant Center account, in place of a file. It takes the layout and the checks of the
[Google Shopping feed](channels.md#google-shopping-feed), so the values are named as Google names
them.

To set one up:

1. In Google Cloud, enable the Merchant API, create a service account and download its JSON key.
2. In Merchant Center, add the service account as a user of the account, with API access.
3. Create a primary data source of the type API, and give its name, `accounts/<account>/dataSources/<id>`.
4. Give the target the account number, the data source, the language of the products and their feed
   label (usually a country code), and paste the JSON key as its credential.

Each delivery sends every product with one request each. What Google refuses is shown in the history
of the delivery, with Google's reason, and the other products go on. Archived records are deleted. A
product is named by its `id`, so a layout must not change the `id` of a record that was sent.

The attributes of the Shopping feed that the API has a place for are sent: text, repeated values
such as `gtin` and `size`, prices, dates, `availability`, `condition`, `age_group`, `gender`, the
custom labels and the images. The others, such as `shipping`, `tax` and the agent attributes, are
left out. The mapping follows Google's reference and has not been run against Google.

A target can follow releases instead of live data. The pre-check holds back what lacks what Google requires, or
has the `id` of another product of the target, and the frozen values are sent. Google drops products that
are not sent again, so those of a release are sent again after a week, as they were frozen; this shows as a
delivery of the release. What Google refuses or disapproves is listed on the release. Rollback is not supported.

Google processes a product after taking it, which can take several minutes. Every 15 minutes the
products of the account are read, and what Google disapproves of a delivered one, in any country or
destination, becomes a rejection of the channel on the record and is added to the report of the
delivery that sent it last. Both go away once Google no longer reports it. Other problems are
warnings, shown with the record's Merchant Center status under Readiness. A target that was set up
before this existed is read from its next delivery on.

`GOOGLE_MERCHANT_API_URL` replaces the hosts of Google, for tests.
