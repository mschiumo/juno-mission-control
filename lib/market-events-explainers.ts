/**
 * One- or two-sentence explainers for Today's Events chips: what the release
 * or meeting is and why a US equity trader cares. Looked up by keyword so the
 * live calendar feed's titles ("Core PCE Price Index m/m", "BOJ Gov Ueda
 * Speaks") resolve without an exhaustive table; the last rules are generic
 * fallbacks so every chip gets something sensible.
 */

export interface ExplainInput {
  type: 'fomc' | 'centralbank' | 'data' | 'gov' | 'earnings';
  /** Raw title: the feed row's title, or our own label for hardcoded events. */
  title: string;
  /** Currency code of the feed row (USD, CNY, …). Hardcoded entries pass the bank's. */
  country?: string;
  /** Short bank code for rate decisions / bank news (Fed, BoJ, PBoC …). */
  bank?: string;
}

interface Region {
  place: string;      // "China", "the eurozone"
  currency: string;   // "the yuan"
  bank: string;       // "the PBoC"
}

const REGIONS: Record<string, Region> = {
  USD: { place: 'the US', currency: 'the dollar', bank: 'the Fed' },
  CNY: { place: 'China', currency: 'the yuan', bank: 'the PBoC' },
  JPY: { place: 'Japan', currency: 'the yen', bank: 'the BoJ' },
  EUR: { place: 'the eurozone', currency: 'the euro', bank: 'the ECB' },
  GBP: { place: 'the UK', currency: 'sterling', bank: 'the BoE' },
  CAD: { place: 'Canada', currency: 'the Canadian dollar', bank: 'the BoC' },
  AUD: { place: 'Australia', currency: 'the Aussie dollar', bank: 'the RBA' },
  CHF: { place: 'Switzerland', currency: 'the franc', bank: 'the SNB' },
  NZD: { place: 'New Zealand', currency: 'the kiwi', bank: 'the RBNZ' },
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------------------
// Rate decisions, by bank
// ---------------------------------------------------------------------------

const RATE_DECISIONS: Record<string, string> = {
  Fed: 'The Federal Reserve sets the fed funds rate and signals what comes next. Statement at 2:00 PM ET, Chair\'s press conference at 2:30: the single biggest scheduled event for US markets.',
  BoJ: 'Bank of Japan policy decision. Japan\'s rate path drives the yen and the carry trade that funds global risk assets, so a hawkish surprise can hit US futures overnight.',
  ECB: 'European Central Bank rate decision for the eurozone, with a press conference 30 minutes later. Moves the euro and European bonds and sets the tone ahead of the US open.',
  BoE: 'Bank of England rate decision, usually with the vote split and Monetary Policy Report. Moves sterling and gilts before the US session.',
  BoC: 'Bank of Canada rate decision. Canada\'s economy tracks the US closely, so its path is often read as a tell for the Fed.',
  SNB: 'Swiss National Bank quarterly rate decision. Moves the franc, a safe-haven currency, and occasionally surprises markets.',
  RBA: 'Reserve Bank of Australia rate decision. Moves the Aussie dollar, a proxy for China-linked risk appetite.',
  RBNZ: 'Reserve Bank of New Zealand rate decision. Often an early mover among developed-market central banks, so it hints at where others may go.',
  PBoC: 'People\'s Bank of China sets the Loan Prime Rates, the benchmark for Chinese lending. A cut signals stimulus for the world\'s second-largest economy and lifts commodities and China-exposed stocks.',
};

// ---------------------------------------------------------------------------
// Keyword rules, first match wins
// ---------------------------------------------------------------------------

type Rule = [RegExp, string | ((r: Region, title: string) => string)];

const US_RULES: Rule[] = [
  [/Core PCE/i, 'The Fed\'s preferred inflation gauge: consumer prices excluding food and energy. A hot print raises the odds the Fed holds or hikes; a cool one supports cuts.'],
  [/\bPCE\b/i, 'Headline personal-consumption inflation, food and energy included. Released with Core PCE, which the Fed weights more heavily.'],
  [/Core CPI/i, 'Consumer prices excluding food and energy. The most-watched monthly inflation read; a surprise moves rates, the dollar and index futures within seconds.'],
  [/\bCPI\b/i, 'Consumer Price Index: the headline measure of US consumer inflation. Out at 8:30 AM ET, it often sets the tone for the whole session.'],
  [/\bPPI\b/i, 'Producer Price Index: wholesale input prices. Leads consumer inflation and feeds PCE estimates, so a surprise shifts rate expectations.'],
  [/ADP/i, 'ADP\'s estimate of private payrolls, out ahead of the official jobs report. A rough preview of nonfarm payrolls.'],
  [/Non-?Farm/i, 'Nonfarm payrolls: net US jobs added last month. The month\'s biggest data event; strong hiring pushes yields up, weak hiring stokes slowdown fears.'],
  [/Unemployment Rate/i, 'Share of the labor force out of work, released with payrolls. A rising rate is an early recession signal the Fed watches closely.'],
  [/Average Hourly Earnings/i, 'Wage growth. Rising pay supports spending but keeps inflation sticky, so it colors how the Fed reads the jobs report.'],
  [/Unemployment Claims/i, 'Weekly first-time jobless claims. A timely pulse on layoffs; a sustained rise points to a softening labor market.'],
  [/JOLTS/i, 'Job openings from the JOLTS survey. Openings per unemployed worker is a Fed favorite for gauging how tight the labor market is.'],
  [/GDP Price Index/i, 'Inflation across everything in GDP. A broader but lower-profile companion to CPI and PCE.'],
  [/Advance GDP/i, 'First estimate of quarterly US growth, annualized. The Advance print moves markets most; later revisions usually less.'],
  [/\bGDP\b/i, 'Quarterly growth in US economic output, annualized. Prelim and Final prints revise the Advance estimate and move markets less unless the change is large.'],
  [/Retail Sales/i, 'Monthly consumer spending at retailers. Consumption is about two-thirds of GDP, so this is a direct read on the economy\'s engine.'],
  [/ISM Manufacturing/i, 'Purchasing managers\' survey of US factories. Above 50 means expansion; the prices-paid component is watched for inflation pressure.'],
  [/ISM (Non-Manufacturing|Services)/i, 'Purchasing managers\' survey of the services sector, the bulk of the US economy. Above 50 is expansion; it tends to move markets more than the factory PMI.'],
  [/\bPMI\b/i, 'S&P Global\'s purchasing managers\' survey. Above 50 means expansion; the Flash version is an early preview of the ISM reports.'],
  [/CB Consumer Confidence/i, 'The Conference Board\'s monthly survey of household optimism. Confident consumers spend; a sharp drop can precede weaker retail sales.'],
  [/Consumer Sentiment|Inflation Expectations/i, 'University of Michigan household survey. Its inflation-expectations reading is a Fed check on whether expectations stay anchored.'],
  [/Durable Goods/i, 'Orders for long-lasting goods like aircraft and machinery. The headline is volatile; the core reading tracks business investment.'],
  [/Housing Starts|Building Permits|Home Sales|Pending Home/i, 'Housing activity: one of the most rate-sensitive parts of the economy, so it reacts early to changes in Fed policy and mortgage rates.'],
  [/Trade Balance/i, 'Exports minus imports. Feeds directly into GDP and signals global demand for US goods.'],
  [/Empire State|Philly Fed|Richmond/i, 'Regional Fed factory survey. An early read on the national ISM manufacturing index.'],
  [/Auction/i, 'Demand at a US Treasury auction. Weak demand (a "tail") pushes yields higher and can weigh on stocks.'],
  [/Beige Book/i, 'The Fed\'s anecdotal survey of business conditions across its districts, published two weeks before each FOMC meeting.'],
  [/FOMC (Meeting )?Minutes/i, 'Detailed record of the last Fed meeting, released three weeks later. Reveals how divided officials were and what would change their stance.'],
  [/Fed Chair/i, 'Remarks from the Fed Chair. Markets parse every word for hints on the rate path; Q&A sessions can move yields sharply.'],
  [/Vice Chair|FOMC Member|Fed Gov|Federal Reserve|FOMC/i, 'A Federal Reserve official speaking publicly. Voting members and the Vice Chair carry the most weight for rate expectations.'],
];

const CHINA_RULES: Rule[] = [
  [/\bCPI\b/i, 'China\'s consumer inflation. Weak readings signal soft domestic demand and raise the odds of PBoC stimulus.'],
  [/\bPPI\b/i, 'China\'s factory-gate prices. A long run of deflation points to overcapacity and weak global goods demand.'],
  [/\bGDP\b/i, 'China\'s quarterly growth: the headline number for commodities, miners and multinationals with China exposure.'],
  [/Caixin/i, 'Caixin purchasing managers\' survey, skewed to smaller private Chinese exporters. Above 50 means expansion.'],
  [/\bPMI\b/i, 'Official Chinese purchasing managers\' survey. Above 50 means expansion; the first monthly read on the world\'s factory floor.'],
  [/Trade Balance/i, 'China\'s exports and imports. A read on global demand and on Chinese appetite for commodities.'],
  [/Retail Sales|Industrial Production/i, 'Monthly China activity data: consumer spending and factory output, released together.'],
  [/New Loans/i, 'Chinese bank lending for the month. A direct gauge of how much credit stimulus is reaching the economy.'],
];

const JAPAN_RULES: Rule[] = [
  [/Tokyo.*CPI/i, 'Tokyo inflation, released weeks before the national figure, so it previews it. Inflation holding above 2% is what lets the BoJ keep raising rates.'],
  [/\bCPI\b/i, 'Japanese consumer inflation. Sustained readings above the BoJ\'s 2% target keep rate hikes, and yen strength, on the table.'],
  [/Tankan/i, 'The BoJ\'s quarterly survey of business sentiment. A key input to its policy decisions.'],
  [/\bGDP\b/i, 'Japan\'s quarterly growth. Weak growth makes BoJ tightening harder to sustain.'],
];

const GENERIC_DATA_RULES: Rule[] = [
  [/\bCPI\b|Inflation/i, (r) => `Consumer inflation in ${r.place}. Shapes ${r.bank}'s rate path and moves ${r.currency}.`],
  [/\bGDP\b/i, (r) => `Growth in ${r.place}'s economic output. A weak print pulls ${r.bank}'s rate expectations lower and weighs on ${r.currency}.`],
  [/Employment|Unemployment|Claimant|Jobs/i, (r) => `Labor-market data for ${r.place}. Strong hiring supports ${r.currency} and a firmer ${r.bank}.`],
  [/Retail Sales/i, (r) => `Consumer spending in ${r.place}. A direct read on domestic demand.`],
  [/\bPMI\b/i, (r) => `Purchasing managers' survey for ${r.place}. Above 50 means expansion.`],
  [/Trade Balance/i, (r) => `${cap(r.place)}'s exports minus imports. A read on external demand.`],
  [/./, (r) => `A ${r.place.replace(/^the /, '')} release the market rates high-impact. Expect a move in ${r.currency} and local rates.`],
];

const BANK_NEWS_RULES: Rule[] = [
  [/Minutes|Summary of Deliberations|Summary of Opinions/i, (r) => `Record of ${r.bank}'s last policy meeting. Shows how split officials were and what would change their stance.`],
  [/Gov|President|Chair/i, (r) => `Remarks from the head of ${r.bank}. Markets read every line for hints on the next rate move; the ${r.currency.replace(/^the /, '')} reacts first.`],
  [/Report|Outlook|Statement|Bulletin/i, (r) => `${cap(r.bank)}'s published outlook or policy report. Sets expectations for upcoming rate decisions.`],
  [/./, (r) => `${cap(r.bank)} commentary. Watched for hints on the next rate move and its effect on ${r.currency}.`],
];

const EARNINGS = 'Quarterly earnings from a large-cap name. Results and guidance can move the stock sharply and set the tone for its sector. BMO = before the open, AMC = after the close.';

const GOV_FALLBACK = 'A scheduled government or legislative event with direct market impact.';

function firstMatch(rules: Rule[], title: string, region: Region): string | undefined {
  for (const [re, text] of rules) {
    if (re.test(title)) return typeof text === 'function' ? text(region, title) : text;
  }
  return undefined;
}

/** Explainer text for a Today's Events chip. Always returns something. */
export function explainMarketEvent({ type, title, country, bank }: ExplainInput): string {
  const region = REGIONS[country ?? 'USD'] ?? REGIONS.USD;

  if (type === 'earnings') return EARNINGS;
  if (type === 'gov') return GOV_FALLBACK;

  if (/Rate Decision$/.test(title) && bank && RATE_DECISIONS[bank]) return RATE_DECISIONS[bank];

  if (type === 'fomc') {
    return firstMatch(US_RULES, title, region) ?? RATE_DECISIONS.Fed;
  }

  if (type === 'centralbank') {
    if (bank && RATE_DECISIONS[bank] && /Rate|Decision/i.test(title) && !/Speaks|Minutes/i.test(title)) return RATE_DECISIONS[bank];
    return firstMatch(BANK_NEWS_RULES, title, region) as string;
  }

  // data
  const scoped =
    country === 'USD' ? firstMatch(US_RULES, title, region)
    : country === 'CNY' ? firstMatch(CHINA_RULES, title, region)
    : country === 'JPY' ? firstMatch(JAPAN_RULES, title, region)
    : undefined;
  return scoped ?? (firstMatch(GENERIC_DATA_RULES, title, region) as string);
}
