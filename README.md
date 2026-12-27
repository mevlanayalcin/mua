# MƯA

**Rain empties the street. MƯA pays the vendor.**

MƯA (Vietnamese for "rain") is rain cover for street vendors and delivery riders in Vietnam. When a city gets 20 mm of rain in a day, every covered person there gets 100,000 VND in USDC on Solana the next morning. There is no claim form.

Try it: **https://mua-rain.fly.dev**. Press *Watch a payout land*. It needs no wallet or login. The page is also in [Vietnamese](https://mua-rain.fly.dev/vi). The pitch deck is a [PDF](https://mua-rain.fly.dev/deck.pdf), also kept in this repository as [`public/deck.pdf`](public/deck.pdf). It is the [web version](https://mua-rain.fly.dev/deck) printed from Chrome with the print rules in [`public/deck.css`](public/deck.css).

![A rain gauge reading 32.8 mm in Đà Nẵng above a printed payout receipt](docs/payout.png)

This is a devnet demo with test tokens. It is not insurance, and no vendor has been covered or paid real money. See [Limits](#limits).

## What you can do in the demo

- See today's rain and forecast for Đà Nẵng, Huế, Hồ Chí Minh City and Hà Nội.
- See what a week of cover costs in each city and month, priced from ten years of rain.
- Write a cover, pay its premium and replay a past rain day. The premium and the payout are real SPL token transfers on Solana devnet.
- Open any transfer on Solana Explorer. The memo on each payout names the cover and the rain day.

A replay is labelled as a replay everywhere, including on chain (`mua:sim-payout:…`). Live payouts use `mua:payout:…`.

## Asking vendors and riders

No vendor or rider has been asked yet whether they want this. [mua-rain.fly.dev/hoi](https://mua-rain.fly.dev/hoi) asks four questions in Vietnamese: what work they do, what the last heavy-rain day did to their income, the most they would pay a week, and how they want to be paid. Someone can also answer for a person they asked, and those answers are counted apart.

It stores the four choices, the hour, and whether the answer was given for someone else. There is no free-text field, and it does not ask for or store a name, a phone number, an address or an IP address. The survey closes after 12 January 2027. From then on the page shows the counts, including if there are none. Anyone can answer and nothing checks who they are, so the counts are unverified.

## How it works

**Trigger.** A Vietnamese calendar day counts when it reaches 20 mm. From 06:00 the next morning, MƯA settles a day as soon as all 24 hours are in. The first total counts, even if it is corrected later.

**Data.** Today's board, the price and the payout all read one weather model, ECMWF IFS, for the city centre, through [Open-Meteo](https://open-meteo.com/).

**Price.** For each day of the year, MƯA takes the share of days since 2017 that reached 20 mm within 15 days of that date. The premium is the expected number of rain days in the week, times the payout, plus 25%, rounded up to 1,000 VND. The minimum is 5,000 VND. ([`lib/price.mjs`](lib/price.mjs))

**Waiting period.** Cover starts on the seventh day after payment and lasts seven days, so nobody can buy it the night before a storm. ([`lib/policy.mjs`](lib/policy.mjs))

**Settlement.** `POST /api/settle` checks every cover that is due and pays the rain days it owes. Anyone may call it. A [GitHub Action](.github/workflows/settle.yml) is scheduled every hour from 06:10 to 10:10 Vietnam time. GitHub can start it late or skip a run; the first scheduled run came at 09:32. The server also runs it at start and every 30 minutes while awake. Each live payout is sent once. A cover handles one operation at a time and the signature is saved before broadcast. Before it pays, settlement also looks on chain for the same memo in a transfer the pool signed for the exact amount. ([`lib/settlement.mjs`](lib/settlement.mjs))

The server is plain Node with no build step.

| Path | What it returns |
|---|---|
| `GET /api/board` | Rain so far today and the forecast for each city |
| `GET /api/quote?city=danang&payout=100000` | Price for the next available week, by month and by year |
| `GET /api/receipts` | Latest transfers and the last settlement check |
| `GET /api/verify?signature=…` | Memo, amount and fee read back from Solana |
| `GET /api/pool` | Demo pool balance |
| `POST /api/covers` | `{ city, payoutVnd }` writes a cover. No name is sent or stored |
| `POST /api/covers/:id/pay` | Sends the premium |
| `POST /api/covers/:id/replay` | Sends the payout for a past rain day |
| `POST /api/settle` | Pays any rain days that are owed |
| `POST /api/answers` | `{ role, loss, pay, rail, proxy }` saves one survey answer |
| `GET /api/answers` | Survey counts |

Cities are `danang`, `hue`, `hcmc` and `hanoi`.

## Run it

You need Node 22.9 or newer.

```bash
npm install
npm test
npm start        # http://localhost:3000, weather and prices only
```

To send devnet transfers, create the demo wallets and test token:

```bash
npm run devnet   # prints an address to fund with 0.05 devnet SOL
npm run devnet   # run again after funding it
npm start
```

The keys go into `.env.devnet`, which git ignores.

## Limits

- **Devnet only.** The USDC here is a test token with no value.
- **Not insurance.** Selling this in Vietnam needs a licensed insurer as a partner and a legal review. Neither has started.
- **Weather model, not a street gauge.** The grid is about 9 km. A downpour on one street can miss it, and a wet reading can pay a dry street.
- **Payouts can come later than 06:00.** They wait for the day's rain total and for the scheduled job above.
- **Everyone in a city is paid on the same day.** At these prices, 2025 would have paid out 118% of what it collected in Đà Nẵng. In the two weeks from 6 October 2020, 11 days would have paid. Real cover needs reserves or a reinsurer.
- **20 mm may be the wrong line.** An October week in Đà Nẵng costs about 188,000 VND. A higher trigger would be cheaper. Vendors have not been asked yet.
- **The one-week wait may be too short.** Longer forecasts exist, though they are less reliable.
- **The server signs the payouts.** The receipts are public, but the decision is not made by a Solana program yet.
- **No identity check.** One shared demo wallet stands in for every vendor, and nothing stops someone enrolling twice.

## Sources

- Rain, including the files in `seed/`: [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its free API is for non-commercial use.
- Currency: [Exchange Rate API](https://www.exchangerate-api.com).
- Street vendors in Hồ Chí Minh City: [StreetNet International, *Weathering the Change*](https://streetnet.org.za/document/weathering-the-change-how-street-vendors-are-shaping-their-future-in-the-face-of-climate-challenges-in-asean/), 2025, Vietnam case study.
- Outdoor workers' income: [NatCen working paper WP2026/1](https://doi.org/10.68206/wtncwp1).
- CEP: [Sài Gòn Đầu Tư Tài Chính, 15 November 2026](https://dttc.sggp.org.vn/giup-cong-nhan-thoat-vong-xoay-tin-dung-den-post139336.html).
- Grassroots unions in Hồ Chí Minh City: [Thanh Niên, 18 December 2026](https://thanhnien.vn/nguoi-ban-ve-so-xe-om-o-tphcm-tham-gia-nghiep-doan-mong-moi-gi-nhat-185261218142329114.htm).
- The app-driver union and its survey: [CafeF, 15 September 2026](https://cafef.vn/tai-xe-xe-cong-nghe-o-tphcm-dang-sau-2-chu-tu-do-la-rat-nhieu-cay-dang-188260915200018203.chn).
- Riders in the rain: [Thanh Niên, 24 May 2024](https://thanhnien.vn/vi-sao-tai-xe-xe-om-cong-nghe-so-troi-mua-185240524164840842.htm). Grab's weather surcharge: [Thanh Niên, July 2022](https://thanhnien.vn/ai-tra-phu-phi-nang-mua-cho-tai-xe-grab-1851476306.htm).
- Rain cover sold with DANA in Indonesia: [Igloo, 29 September 2026](https://iglooinsure.com/press/igloo-dana-parametric-rain-protection-insurance-indonesia/).
- Weather index pilot in Quảng Trị: [MSIG Vietnam, 27 November 2026](https://www.msig.com.vn/en/whats-new/msig-vietnam-and-anchor-resilience-launch-weather-index-insurance-pilot-in-quang-tri-with).
- Heat cover for SEWA members in India: [NPR, 16 July 2025](https://www.npr.org/sections/goats-and-soda/2025/07/16/g-s1-76948/hot-temperatures-insurance-gig-workers).
- Drivers in Hồ Chí Minh City: [Sài Gòn Giải Phóng, 10 November 2026](https://www.sggp.org.vn/be-do-an-sinh-cho-lao-dong-tu-do-bai-2-trach-nhiem-tu-nhieu-phia-post880923.html).
- Weather index cover by Igloo and PVI: [Microinsurance Network](https://microinsurancenetwork.org/posts/index-insurance-in-vietnam-a-new-case-for-blockchain).
- Fonts: Be Vietnam Pro and IBM Plex Mono, SIL Open Font License (texts in `public/fonts`).

Built by [Mevlana Yalcin](https://github.com/mevlanayalcin) with AI coding tools for Superteam Vietnam's Build Station: Winter Challenge. MIT licensed.
