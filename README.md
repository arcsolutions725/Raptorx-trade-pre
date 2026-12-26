🦖 RaptorX - Intelligent Multi-Chain Trading Intelligence Platform

RaptorX is an advanced AI-powered trading intelligence platform designed for cryptocurrency and prediction market trading. It provides real-time market analysis, technical indicators, and AI-generated trading reports across multiple blockchains including Solana, BNB Smart Chain, and Ethereum/Polygon. The platform also features comprehensive prediction market analysis through Polymarket and Kalshi integrations.

🌟 Key Features

🔍 Rex Screener

- **Multi-Chain Token Analysis**: Monitor trending tokens on Solana and BNB Smart Chain with live price feeds
- **AI-Generated Reports**: Get detailed analysis powered by OpenAI for any token across supported chains
- **Technical Indicators**: Advanced charting with RSI, MACD, Bollinger Bands, and more
- **Dexscreener Integration**: Direct integration with market data APIs
- **BNB Analytics**: Security analytics and holder distribution analysis for BNB Smart Chain tokens
- **Chain Detection**: Automatic chain detection from token addresses and market data

📈 RexMarkets - Prediction Market Intelligence

- **Polymarket Integration**: Full integration with Polymarket for prediction market trading and analysis
- **Kalshi Integration**: Access to Kalshi prediction markets with AI-powered insights
- **Market Reports**: AI-generated analysis for prediction markets and events
- **Market Chat**: Interactive AI assistant for prediction market discussions
- **Trading Support**: Direct trading capabilities for prediction markets
- **Market Analytics**: Real-time market data, order books, and position tracking

🤖 Rex Chat

- **Interactive AI Assistant**: Chat with AI about specific tokens, markets, and trading conditions
- **Conversation History**: Persistent chat sessions tied to generated reports
- **Context-Aware Responses**: AI understands your portfolio and trading history
- **Market-Specific Chat**: Separate chat functionality for prediction markets

💱 Swap & Exchange

- **Multi-Chain Swaps**: Token swaps across supported blockchains
- **Buy/Sell on Base**: swaps through 0x with the user's RaptorX (Privy) wallet
- **Transaction Tracking**: Track swap transactions and earn points
- **Points System**: Earn points for trading activity

🏆 Gamified Experience

- **Leaderboard System**: Compete with other traders based on activity and performance
- **Daily Missions**: Complete tasks to earn points and climb the rankings
- **Referral Program**: Invite friends and earn rewards
- **User Progress Tracking**: Monitor your trading activity and achievements
- **Points Rewards**: Earn points for reports, swaps, and daily activities

📊 Technical Analysis Suite

- **Multi-timeframe Analysis**: 1m, 5m, 15m, 1h, 4h, 1d charts
- **Volume Analysis**: Track trading volume patterns and anomalies
- **Price Action Indicators**: Support/resistance levels, trend analysis
- **Custom Indicators**: Tailored indicators for DeFi tokens across chains
- **Real-time Data**: Live market data updates and price feeds

🛠️ Technology Stack

**Frontend**
- Next.js 16 with App Router
- React 19 with TypeScript
- TailwindCSS 4 for styling
- Framer Motion for animations
- Recharts for data visualization

**Authentication**
- Privy for Web3 wallet integration (Ethereum, Solana, BNB Smart Chain)
- Phantom wallet direct integration
- Support for multiple wallet providers (MetaMask, Coinbase Wallet, WalletConnect, Phantom, Solflare, Backpack, OKX)

**Database**
- PostgreSQL with Prisma ORM
- Prisma Accelerate for connection pooling

**AI Integration**
- OpenAI GPT for report generation and chat
- AI SDK (Vercel AI) for streaming responses

**Blockchain**
- Solana Web3.js for Solana on-chain data
- Ethers.js for Ethereum/Polygon interactions
- Viem and Wagmi for Ethereum ecosystem
- @solana/kit for Solana wallet management
- 0x Swap API (Base) for Buy/Sell

**APIs & Services**
- Dexscreener API for market data
- CoinGecko API for token information
- Polymarket API for prediction markets
- Kalshi API for prediction markets
- Birdeye API for Solana analytics
- Custom trading APIs

**Deployment**
- Vercel with edge functions
- Vercel Analytics and Speed Insights
- Vercel Blob for file storage

⚡ Performance

- **Optimized for edge**: Next.js 16 App Router, edge functions, streaming SSR
- **Fast data**: Request batching, TanStack Query caching, incremental revalidation
- **Database efficiency**: Prisma with connection pooling and indexed queries
- **UI responsiveness**: React 19 concurrent rendering, memoization, virtualization
- **Assets**: Route-level code splitting, prefetch, and image optimization
- **Reliability**: Debounced inputs, retry with backoff, and rate limiting

🚀 Quick Start

**Prerequisites**

- Node.js 20.18.0 or higher
- PostgreSQL database
- Environment variables (see below)

**Installation**

1. **Clone the repository**
   ```bash
   git clone https://github.com/Typhon0130/raptorx-trade
   cd raptorx-trade
   ```

2. **Install dependencies**
   ```bash
   npm ci
   ```

3. **Set up environment variables**
   
   Create a `.env.local` file in the root directory:
   ```env
   # Database
   DATABASE_URL="postgresql://username:password@localhost:5432/raptorx"
   
   # Privy Authentication
   NEXT_PUBLIC_PRIVY_APP_ID="your_privy_app_id"
   PRIVY_APP_SECRET="your_privy_app_secret"
   
   # OpenAI
   OPENAI_API_KEY="your_openai_api_key"
   
   # API Keys (optional)
   DEXSCREENER_API_KEY="your_dexscreener_key"
   COINGECKO_API_KEY="your_coingecko_key"
   
   # Blockchain RPC URLs (optional, defaults provided)
   NEXT_PUBLIC_POLYGON_RPC_URL="your_polygon_rpc_url"  # default: polygon-bor-rpc.publicnode.com, then polygon.drpc.org
   ```

4. **Set up the database**
   ```bash
   npx prisma generate
   npx prisma db push
   ```

5. **Run the development server**
   ```bash
   npm run dev
   ```

6. **Open the application**
   
   Navigate to http://localhost:3000

📖 Usage Guide

**Getting Started**

1. **Connect Your Wallet**: Use Privy or Phantom to connect your wallet (supports Solana, Ethereum, or BNB Smart Chain)
2. **Explore Trending Tokens**: Browse the real-time trending table on the main page (filter by chain)
3. **Generate Reports**: Click on any token to generate an AI-powered analysis report
4. **Use Technical Analysis**: View detailed charts and indicators for informed trading decisions
5. **Chat with Rex**: Ask questions about tokens, market conditions, or trading strategies
6. **Access RexMarkets**: Navigate to `/rexmarkets` for prediction market analysis and trading

**Daily Missions**

Complete daily tasks to earn points:
- Generate trading reports
- Use the chat feature
- Analyze technical indicators
- Share referral links
- Execute swaps

**Advanced Features**

- **Multi-Chain Support**: Switch between Solana, BNB Smart Chain, and Ethereum networks
- **Report History**: Review past analyses and track your predictions
- **System Reports**: Access pre-generated reports for popular tokens
- **Social Features**: Share reports and compete on leaderboards
- **Swap Tracking**: Monitor your swap transactions and earn points
- **Prediction Markets**: Trade and analyze markets on Polymarket and Kalshi

🏗️ Architecture

**Frontend Structure**

```
src/
├── app/                    # Next.js App Router
│   ├── api/                # API routes
│   │   ├── bnb-analytics/  # BNB chain analytics
│   │   ├── chat/           # AI chat endpoints
│   │   ├── generate-report/# Crypto report generation
│   │   ├── generate-market-report/ # Market report generation
│   │   ├── kalshi/         # Kalshi API integration
│   │   ├── polymarket/     # Polymarket API integration
│   │   ├── swaps/          # Swap transaction tracking
│   │   └── ...
│   ├── rexmarkets/         # Prediction markets section
│   ├── claw-v5/            # Additional features
│   └── page.tsx            # Main application page
├── components/             # React components
│   ├── rexscreener/        # Token analysis components
│   ├── leaderboard/        # Gamification features
│   ├── swap/               # Swap functionality
│   ├── analytics/          # Analytics components
│   └── providers/          # Context providers
├── hooks/                  # Custom React hooks
├── lib/                    # Utility functions
│   ├── api/                # API client functions
│   ├── auth/               # Authentication utilities
│   └── utils/              # General utilities
├── contexts/               # React contexts
├── providers/              # App providers
├── types/                  # TypeScript type definitions
└── utils/                  # Helper functions
```

**API Endpoints**

**Crypto Trading**
- `/api/trending` - Real-time token data across chains
- `/api/generate-report` - AI crypto report generation
- `/api/regenerate-report` - Regenerate existing reports
- `/api/technical-analysis` - Technical indicators
- `/api/reports` - Report management
- `/api/systemreports` - System-generated reports
- `/api/bnb-analytics` - BNB chain security analytics

**AI & Chat**
- `/api/chat` - AI chat functionality for crypto
- `/api/market-chat` - AI chat for prediction markets
- `/api/conversations/[reportId]/message` - Conversation management

**Prediction Markets**
- `/api/polymarket/*` - Polymarket integration (markets, orderbook, positions, etc.)
- `/api/kalshi/*` - Kalshi integration (markets, categories, series, etc.)
- `/api/generate-market-report` - AI market report generation

**User & Social**
- `/api/user` - User management
- `/api/leaderboard` - User rankings and points
- `/api/daily-tasks` - Mission system
- `/api/referral` - Referral program

**Trading**
- `/api/swaps/points` - Swap transaction points

**Data**
- `/api/dexscreener` - Dexscreener data
- `/api/crypto/top` - Top tokens data

🔧 Development

**Database Management**

```bash
# Generate Prisma client
npm run db:generate
# or
npx prisma generate

# Push schema changes
npm run db:push
# or
npx prisma db push

# Create migration
npm run db:migrate
# or
npx prisma migrate dev

# View database
npm run db:studio
# or
npx prisma studio

# Reset database (WARNING: deletes all data)
npm run db:reset
```

**Code Quality**

```bash
# Run linting
npm run lint

# Type checking
npx tsc --noEmit

# Build the application
npm run build
```

**Available Scripts**

- `npm run dev` - Start development server
- `npm run build` - Build for production (includes db push and prisma generate)
- `npm run start` - Start production server
- `npm run lint` - Run ESLint

🌐 Deployment

**Vercel Deployment**

1. Connect your GitHub repository to Vercel
2. Set environment variables in Vercel dashboard
3. Deploy automatically on push to main branch

**Environment Variables for Production**

Ensure all required environment variables are set in your production environment:

- Database connection strings (DATABASE_URL)
- API keys for external services (OpenAI, Dexscreener, CoinGecko, etc.)
- Authentication secrets (Privy App ID and Secret)
- RPC URLs for blockchain networks

**Build Process**

The build process automatically:
1. Pushes database schema changes
2. Generates Prisma client
3. Builds Next.js application

🤝 Contributing

We welcome contributions to RaptorX! Please follow these guidelines:

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/amazing-feature`
3. Commit your changes: `git commit -m 'Add amazing feature'`
4. Push to the branch: `git push origin feat/amazing-feature`
5. Open a Pull Request

**Development Guidelines**

- Follow TypeScript best practices
- Write meaningful commit messages
- Test your changes thoroughly
- Update documentation as needed
- Ensure all linting checks pass

📄 License

This project is proprietary software. All rights reserved.

🆘 Support

For support and questions:

- Create an issue in this repository
- Join our Discord community
- Email: support@raptorx.trade

🚧 Roadmap

**Upcoming Features**

- Mobile app (React Native)
- Advanced portfolio tracking
- Automated trading signals
- NFT collection analysis
- Advanced charting tools
- Social trading features
- More prediction market integrations
- Enhanced cross-chain swap capabilities

**Recently Added**

- ✅ Multi-chain support (Solana, BNB Smart Chain, Ethereum/Polygon)
- ✅ Polymarket integration
- ✅ Kalshi integration
- ✅ BNB analytics
- ✅ Swap functionality
- ✅ Phantom wallet direct integration

---
Built with ❤️ for the crypto and DeFi community

RaptorX - Where AI meets multi-chain trading intelligence

Trading (0x on Base)
--------------------

Buy/Sell, withdrawals, PnL, PnL cards and the portfolio: contracts in `src/lib/contracts/`, server code in
`src/lib/trading/`, hooks in `src/hooks/trading/`. The server never holds keys: it prepares transactions, the user's
Privy wallet signs them, and they are recorded only once they are on Base.

Users pay with ETH, USDC or WETH (Buy) and receive one of them (Sell); network fees are always paid in ETH. None of the
three can be the traded token, so there is no direct ETH ↔ USDC swap or wrapping. Paying with USDC or WETH (and
selling any token) first approves exactly that trade's amount, never an unlimited amount, so the wallet asks twice.

Environment variables (server only unless they start with `NEXT_PUBLIC_`):

| Variable | Needed | What it is |
|---|---|---|
| `ZEROX_API_KEY` | yes | 0x Swap API key. Without it every price and quote answers "temporarily unavailable" |
| `PRIVY_APP_SECRET`, `NEXT_PUBLIC_PRIVY_APP_ID` | yes | The server reads the user's wallets from Privy and checks login tokens |
| `SWAP_FEE_BPS`, `SWAP_FEE_RECIPIENT` | for a fee | RaptorX's fee (100 = 1%, at most 300) and the Base address that receives it. No fee until both are set. Limit fills use the same fee |
| `PRIVY_AUTHORIZATION_PRIVATE_KEY`, `NEXT_PUBLIC_PRIVY_LIMIT_SIGNER_ID` | for limit fills | Privy authorization key and key-quorum id. The trader adds this signer before a limit order can fill while they are offline |
| `NEXT_PUBLIC_PRIVY_LIMIT_POLICY_ID` | optional | Privy policy that limits what the limit-order signer may send |
| `LIMIT_ORDERS_PAUSED` | optional | `true` pauses new limit fills. Cancel stays available |
| `LIMIT_ORDER_SECRET` | optional | Encrypts stored limit-order signatures. Falls back to `PRIVY_APP_SECRET` |
| `LIMIT_ORDERS_ENABLED` | optional | `false` turns limit orders off. Market swaps stay available |
| `LIMIT_ORDERS_SHADOW` | optional | `true` checks routes without sending fills |
| `LIMIT_ORDERS_CANARY_WALLETS` | optional | Comma-separated wallets allowed to place and fill during a canary |
| `BASE_RPC_URL` | strongly advised | Private Base RPC with about a day of history (Alchemy does). The public one is rate limited |
| `CRON_SECRET` | yes | Vercel sends it to `/api/swap/reconcile`, `/api/limit-orders/evaluate`, `/api/limit-orders/coverage`, `/api/limit-orders/metrics`, `/api/limit-orders/dashboard` and `/api/portfolio/snapshot` (see `vercel.json`); without it they answer 401 |
| `PRIVY_VERIFICATION_KEY` | optional | Privy's verification key, so login tokens are checked without a call to Privy |
| `PRIVY_WEBHOOK_SECRET` | optional | Signing secret of the Privy webhook (`/api/webhooks/privy`): records key exports and account changes |
| `NEXT_PUBLIC_SITE_URL` | optional | Public address used in shared PnL card links (default `https://raptorx.trade`); `PNL_SHARE_BASE_URL` overrides it |
| `BLOCKED_TOKENS` | optional | Token addresses nobody may trade here, comma separated |

Limit orders use the RaptorX embedded wallet. External wallets stay on Market. Fills use a Privy session signer and a fresh 0x route; the server never holds the user key. Pause with `POST /api/limit-orders/pause` and `{ paused, scope }` where scope is `global`, `router`, or `token:<address>`. Metrics are at `/api/limit-orders/metrics`. The monitoring dashboard is `/api/limit-orders/dashboard`. Both need the cron secret. To roll back fills, set `LIMIT_ORDERS_PAUSED=true` or `LIMIT_ORDERS_ENABLED=false`; cancel stays available.

The new database tables are added by `prisma db push` (part of `npm run build`); no existing table changes.
Tests: `npm test` (unit, no network) and `scripts/e2e/README.md` (end to end, against a throwaway database).

### Log in with X (Twitter)

The login popup has "Continue with X", and the profile has "Connect X" for accounts made another way. Both go
through Privy (`src/components/providers/XLoginProvider.tsx`), so an X login gets its Base (EVM) and Solana
wallets like any other login.

- **What gets copied.** After login, `POST /api/user/x` reads the X account from Privy on the server:
  - the handle, name and profile picture;
  - the follower count, from X's API.
- **Username.** A made-up name ("Lion4821") becomes the X handle. A name the user chose is kept.
- **Where it shows.** The profile picture, @handle and "5.2K followers" appear on the profile, the header avatar
  and the leaderboard.
- **Refresh.** Once a day per user (`src/lib/x/`).

| Setting | Needed | What it is |
|---|---|---|
| Privy dashboard → Login methods → Socials → **X** | yes | Switch it on in every Privy app (production and staging). Without it the X button reports that X login isn't switched on |
| `TWEETAPI_API_KEY` | for follower counts and tweet search | tweetapi.com API key. When set, profile lookups and the tweet search for reports, What's New and Claw use TweetAPI; `X_BEARER_TOKEN` and `TWITTER_API_KEY` are then unused |
| `X_BEARER_TOKEN` | for follower counts | Bearer token of an app in the X Developer Console (pay-per-use, about $0.01 per user read). Without it the handle and picture still show and follower counts don't |
| Privy dashboard → identity tokens | optional | Lets the server read the X account from the login token instead of calling Privy's (rate-limited) user lookup |

The X columns (`xUserId`, `xUsername`, `xName`, `xAvatarUrl`, `xFollowers`, `xSyncedAt`) are added to `User` by
`prisma db push` on deploy. All six are optional, so existing rows are untouched.

### Any-coin deposits

A user can send almost any coin on another EVM network to their RaptorX Base address, and it is turned into ETH on
Base at that same address. Code: `src/lib/anyDeposit/`, `src/hooks/useAnyCoinDeposits.ts`, the "From other networks"
part of the Deposit popup, and `/api/deposits/convert`.

- **When it runs.** The address is the same on every EVM network, so the coin lands in the user's own wallet there.
  While they are signed in to RaptorX, the app finds it (Alchemy) and sells it through [Relay](https://relay.link)
  for ETH delivered on Base, in about a minute.
  - It runs silently, like Buy/Sell.
  - Nothing happens while they are signed out; the coin waits in their wallet.
  - Nothing is ever lost: a coin Relay can't sell stays where it is.
- **Networks** (`src/lib/anyDeposit/chains.ts`): Ethereum, Arbitrum, Optimism, Polygon, BNB Chain, Avalanche,
  Robinhood Chain, Linea, Unichain, World Chain, Ink, Soneium, Gnosis, Berachain, ApeChain and Monad. (Plasma is
  left out: Alchemy's Portfolio API doesn't read it.)
- **Fee.** $2 + 0.1% of the amount, minimum $10 (`src/lib/anyDeposit/fee.ts`).
  - It is a Relay app fee inside the same transaction.
  - It builds up as a USDC balance at Relay for `DEPOSIT_FEE_RECIPIENT`.
  - Claim it at https://relay.link/claim-app-fees by signing with that wallet (a multisig works there too). The
    claim's gas comes out of the balance; Relay states no other charge.
- **Gas.** The user's wallet pays it, on every network (Privy's paid sponsorship isn't used).
  - The network's own coin converts by itself: a little is kept back for the fee (`gasReserve` in `chains.ts`:
    0.0002 ETH on most ETH networks, 0.0008 on Linea, 0.001 on Ethereum, 1 POL, 0.002 BNB, 0.02 AVAX…).
  - A token needs some of the network's own coin beside it; until then it shows "Needs gas" and waits.
  - Optional: with Privy's paid plan, set `NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP=on` and Privy pays instead on every
    network except Polygon and BNB Chain (Polymarket, Myriad and Predict.fun sign with this wallet there, and
    sponsorship upgrades it with EIP-7702) and Avalanche (not sponsored by Privy).
- **Never converted.**
  - Anything on Base (the trading wallet).
  - Myriad and Predict.fun cash on BNB Chain: USDT, USD1, USDC, and BNB.
  - Polymarket cash on Polygon: USDC.e, USDC, pUSD.
- **Safety.** Every transaction is checked on the server and again in the browser before signing:
  - it goes only to Relay's pinned contracts;
  - it approves exactly the amount;
  - it pays ETH on Base to the same wallet.
- **One at a time.** Each coin converts in one conversion at a time across tabs and devices (`DepositConversion`).
  A failed coin waits before it is tried again (a day if Relay can't sell it).

| Setting | Needed | What it is |
|---|---|---|
| `DEPOSIT_FEE_RECIPIENT` | yes | Wallet (`0x` address) the fee accrues to. Claim it by signing with that wallet at relay.link/claim-app-fees (a multisig works there too). The feature is off until it is set |
| `ALCHEMY_API_KEY` | yes | Reads balances on the other networks (Portfolio API; enable those networks in the Alchemy app). If unset, the key in an Alchemy `BASE_RPC_URL` is used |
| `RELAY_API_KEY` | yes, before 2027-02-23 | Relay API key: https://dashboard.relay.link → create an App (its first key comes with it). Without it the old keyless quote API is used: Relay throttles it since 2026-12-11, cuts its limits further from 2027-01-09 and turns it off on 2027-02-23. Relay's docs also only tie the fee balance to keyed requests |
| `NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP` | no | `on` = Privy pays the gas (see Gas). Also needs Privy dashboard → Fee sponsorship → **Sponsor gas fees** on, the networks selected (all above except Polygon, BNB Chain and Avalanche), client transactions allowed, credits, and Privy's TEE wallets (paid plan). Leave unset otherwise |

The `deposit_conversions` table is added by `prisma db push` on deploy (a new table; nothing existing changes).

### Prediction markets

Polymarket runs on `@polymarket/client` in the browser (`src/lib/polymarket/`, `src/providers/TradingProvder.tsx`,
`src/hooks/usePolymarketTrading.ts`). The user's Privy wallet signs; trades settle in their Polymarket wallet (a
Deposit Wallet, or the Safe the old integration made). Our builder key only signs relayer requests through
`/api/polymarket/sign`, so it never reaches the browser.

| Variable | Needed | What it is |
|---|---|---|
| `POLYMARKET_API_KEY`, `POLYMARKET_API_SECRET`, `POLYMARKET_API_PASSPHRASE` | yes, for Polymarket trading | Builder API key from polymarket.com → Settings → Builders. Without them every Buy/Sell says trading isn't switched on |
| `NEXT_PUBLIC_POLYMARKET_BUILDER_CODE` | yes, for credit | The Builder Code from the same page (`0x` + 64 hex). Signed into every order so volume counts for RaptorX. Read at build time: redeploy after changing it |
| `LIMITLESS_API_TOKEN_ID`, `LIMITLESS_API_TOKEN_SECRET` | for Limitless trading | Limitless partner API token (scopes trading, account_creation, delegated_signing) |
| `MYRIAD_API_KEY`, `MYRIAD_API_SECRET` | key yes, secret advised | Myriad API key; with the secret the key is HMAC-signed, as Myriad requires since its auth change |
| `NEXT_PUBLIC_KALSHI_BUYS_OPEN` | optional | `true` shows Kalshi buys again (paused while DFlow returns no buy routes) |
| `NEXT_PUBLIC_PREDICTION_FEE_RECIPIENT` | for a fee | RaptorX's fee wallet (`0x` address) for Limitless, Myriad and Predict.fun trades. No fee until it is set. Add it as Config (public), not Secret; redeploy after changing it |
| `NEXT_PUBLIC_PREDICTION_FEE_BPS` | optional | That fee's rate: 100 = 1% (the default), at most 300 |

**RaptorX's trading fee.**
- **Polymarket** uses its builder fee. Set the rates on polymarket.com → Settings → Builders: at most 1% on orders
  that fill at once and 0.5% on limit orders that wait on the book. A rate change takes effect 3 days after it is
  scheduled, and the rate can change once every 7 days. Polymarket pays the fees daily to the wallet that owns the
  builder profile; `NEXT_PUBLIC_PREDICTION_FEE_RECIPIENT` doesn't apply.
- **Limitless, Myriad and Predict.fun** have no fee field of their own (`src/lib/tradeFee/`).
  - After an order fills, the trader's wallet sends the fee to `NEXT_PUBLIC_PREDICTION_FEE_RECIPIENT`. It is one
    extra wallet confirmation, in USDC on Base for Limitless and in the market's stablecoin on BNB Chain for the
    other two.
  - On a buy the fee comes out of the amount typed. On a sale it comes out of what the sale brings in.
  - The fee covers only what fills right away. A limit order that rests on the book and fills later isn't charged.
  - A fee that couldn't be sent is added to that wallet's next fee on the same device.

Polymarket's unverified builder tier pays network fees for 100 relayer transactions a day across all users (a new
user's first trade uses 2, each claim or withdrawal 1). Apply for the Verified tier at builder@polymarket.com.
