# Listing feed format

A file an operator can send Matchi instead of having its pages read. One row is one room.

- **CSV** (UTF-8, comma-separated, first line names the columns, values with commas in double quotes) or **JSON** (a list of objects with the same names). Column order does not matter, and columns you do not use can be left out.
- **Send every room each time**, full ones included. A room that is missing from the file is treated as no longer on offer.
- **Empty means "not stated". `0` means "there is none".** For a fee these are very different: an empty fee is shown to people as unknown, and `0` as free.
- Amounts are whole yen, digits only: `52000`, not `¥52,000`.
- Send nothing about residents, and no descriptions. A column that is not in this list is refused.

| Column                                                                                                       | Needed | Value                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `house_url`                                                                                                  | yes    | The house's page on your own site. It identifies the house, so keep it the same                                                                              |
| `house_name`                                                                                                 |        |                                                                                                                                                              |
| `kind`                                                                                                       | yes    | `share_house`, `apartment` or `house`. The same for every room of a house                                                                                    |
| `address`                                                                                                    |        | In Japanese, to the block if possible: `東京都中野区中央4丁目2-1`                                                                                            |
| `stations`                                                                                                   |        | Station and minutes on foot, separated by `;`: `中野:9;新中野:6`                                                                                             |
| `built_year`                                                                                                 |        | `1998`                                                                                                                                                       |
| `room`                                                                                                       | yes    | Room number or name, once per house. Use the number if there is one: a room known only by a name counts as a new room when its size, layout or floor changes |
| `status`                                                                                                     | yes    | `open`, `soon` (then give `available_from`) or `full`                                                                                                        |
| `available_from`                                                                                             |        | `2027-01-31`                                                                                                                                                 |
| `rent_yen`                                                                                                   | yes    | Rent a month, without fees                                                                                                                                   |
| `common_yen`, `utilities_yen`                                                                                |        | Fees a month                                                                                                                                                 |
| `total_yen`                                                                                                  |        | Rent plus monthly fees. If given, it must add up                                                                                                             |
| `deposit_yen`, `key_money_yen`, `agency_yen`, `guarantor_yen`, `cleaning_yen`, `contract_yen`, `renewal_yen` |        | Fees paid once, or at renewal                                                                                                                                |
| `size_sqm`                                                                                                   |        | `9.5`                                                                                                                                                        |
| `layout`                                                                                                     |        | `1K`, `2LDK`                                                                                                                                                 |
| `floor`, `min_months`                                                                                        |        | Whole numbers                                                                                                                                                |
| `facts`                                                                                                      |        | `name=yes`, `name=no` or `name=number`, separated by `;`: `foreigners_ok=yes;min_age=20`. The names are in `shared/src/contracts/facts.ts`                   |
| `photos`                                                                                                     |        | Addresses of photos on your site, separated by `;`. Matchi links to them and keeps no copy                                                                   |
| `updated_on`                                                                                                 |        | `2026-12-27`                                                                                                                                                 |

```csv
house_url,house_name,kind,address,stations,room,status,available_from,rent_yen,common_yen,total_yen,deposit_yen
https://homes.example/nakano,Nakano House,share_house,東京都中野区中央4丁目2-1,中野:9,101,open,,52000,12000,64000,30000
https://homes.example/nakano,Nakano House,share_house,東京都中野区中央4丁目2-1,中野:9,102,soon,2027-02-01,50000,12000,62000,0
```

## What happens to a file

| Case                                                             | Result                                                                                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A row fails a check                                              | That row is dropped and named, with its reason. What is stored about its house's other rooms stays, and none of them is closed because it is missing |
| More than 2% of the rows fail                                    | Nothing is changed                                                                                                                                   |
| Half or more of the rooms on offer are missing (from 8 rooms up) | Nothing is changed. `--accept-drop` says it is true                                                                                                  |
| An unknown or missing column, or a file that can't be read       | Nothing is changed                                                                                                                                   |

To take one in on this computer. The source has to be in `listing_sources`, switched on, with `door = 'stored'` and the operator's written permission noted:

```sh
pnpm worker:once --source <id> --feed rooms.csv
```
