# Ruckline — Rugby Union Analytics, ML Predictions & News Intelligence

Ruckline is a full-stack rugby union statistics, machine learning backtesting, and AI-grounded news analysis platform built with React, TypeScript, Tailwind CSS, Express, Python 3.11, and Cloud SQL PostgreSQL (`pgvector`). Historical national and club rugby records are sourced from [`seanyboi/rugbydata` (v3)](https://github.com/seanyboi/rugbydata/tree/main/data/v3) and enriched with RSS/ESPN feeds and on-request Gemini web-grounded briefings.

---

## 1. How Baseline Elo Ratings Are Computed

Baseline team ratings (`elo_rating`) are computed chronologically in Python (`python/scoring_engine.py`) over all completed matches in the database, sorted strictly from oldest to newest so future outcomes never leak into past ratings.

### 1.1 Starting Ratings & Parameters

| Parameter | Value | Purpose |
|---|---|---|
| Initial National Team Elo | `1560.0` | Slight tier head start for international test sides (`1550.0` in ML feature builder) |
| Initial Club Team Elo | `1500.0` | Neutral baseline for professional club sides |
| Home-Field Advantage (`H`) | `+48.0` Elo pts | Reflects rugby union's consistent home advantage |
| Base Update Factor (`K`) | `28.0` | Controls how fast ratings react to a single match result |

### 1.2 Step-by-Step Formula

For each completed match between a Home team ($R_H$) and an Away team ($R_A$):

1. **Expected Home Win Score ($E_H$):**
   $$E_H = \frac{1}{1 + 10^{-(R_H + 48 - R_A) / 400}}$$
   A rating gap of `+400` points corresponds to a ~90.9% expected win rate; `0` gap (after home advantage) corresponds to 50%.

2. **Actual Outcome ($S_H$):**
   - Home win: $S_H = 1.0$
   - Draw: $S_H = 0.5$
   - Away win: $S_H = 0.0$

3. **Margin-of-Victory Multiplier ($\text{MOV}$):**  
   Inspired by World Rugby's 15-point bonus threshold, larger winning margins carry more weight while capping extreme blowouts so one mismatch does not distort ratings:
   $$\text{MOV} = \begin{cases} 1.50 & \text{if } |Score_H - Score_A| \ge 15 \\ 1.00 + 0.35 \times \dfrac{|Score_H - Score_A|}{15} & \text{if } |Score_H - Score_A| < 15 \end{cases}$$

4. **Zero-Sum Rating Exchange ($\Delta$):**
   $$\Delta = 28.0 \times \text{MOV} \times (S_H - E_H)$$
   $$R_H^{\text{new}} = R_H + \Delta, \qquad R_A^{\text{new}} = R_A - \Delta$$
   Whatever Elo points the winner gains, the loser forfeits.

### 1.3 Worked Elo Example: Newcastle vs Bath

Suppose **Newcastle** enters at $R_H = 1441.1$ and **Bath** enters at $R_A = 1536.6$.

- **Effective Home rating difference:**
  $$d = 1441.1 + 48.0 - 1536.6 = -47.5$$
- **Expected Home score:**
  $$E_H = \frac{1}{1 + 10^{-(-47.5)/400}} = \frac{1}{1 + 10^{0.11875}} \approx 0.432 \quad (43.2\% \text{ expected for Newcastle})$$

Now compare two possible outcomes:

- **Scenario A — Bath wins 34–16 (18-point margin, expected favorite wins comfortably):**
  - $S_H = 0.0$, margin $= 18 \ge 15 \implies \text{MOV} = 1.50$
  - $\Delta = 28.0 \times 1.50 \times (0.0 - 0.432) = -18.1$
  - **New Ratings:** Newcastle drops to `1423.0`; Bath rises to `1554.7`.
- **Scenario B — Newcastle pulls off a 24–21 home upset (3-point margin):**
  - $S_H = 1.0$, margin $= 3 \implies \text{MOV} = 1.00 + 0.35 \times (3 / 15) = 1.07$
  - $\Delta = 28.0 \times 1.07 \times (1.0 - 0.432) = +17.0$
  - **New Ratings:** Newcastle jumps to `1458.1`; Bath falls to `1519.6`.

> **Companion Team Ratings:** Alongside Elo, `scoring_engine.py` also tracks a **Glicko-2 rating** with Rating Deviation (`RD`, starting at `160.0` and shrinking with match volume) to quantify uncertainty, plus shrinkage-adjusted **Attack Strength** and **Defense Strength** ratios relative to league-average points per game (`23.5` pts default).

---

## 2. Upcoming Matches: Multi-Model Odds, Probabilities & Edge Guide

On the **Upcoming** page, selecting any scheduled or live match displays two core pricing/prediction panels: the **Matchup Consensus Hero** and the **Multi-Model Predictions, Confidence & Market Odds Edge** table. Below is a full breakdown of every column and indicator.

### 2.1 Implied Market Odds (Decimal) vs Fair Odds (H/A)

Both are displayed in **European decimal odds** format, where odds of `2.00` mean a 1-unit stake returns `2.00` units total (`1.00` unit profit + `1.00` unit stake).

#### A. Implied Market Odds (Dropdown `Odds H ... · A ...` and Table Header)
Displayed next to each fixture in the dropdown (for example, `Odds H 2.34 · A 1.78`) and at the top of the **Multi-Model Odds & Edge** section. Because open sports feeds do not always supply live bookmaker feeds, Ruckline derives realistic baseline decimal market odds (`deriveRealisticMarketOdds` in `src/server/rugbyDataSync.ts`) directly from each team's live Elo rating, home-field advantage, rugby's draw rate, and a standard **5.5% bookmaker margin (overround = `1.055`)**:

1. Raw Elo Home win probability:
   $$p_H^{\text{raw}} = \frac{1}{1 + 10^{-(R_H + 48 - R_A)/400}}$$
2. Match closeness ($1$ for a dead-even match, $0$ for a total mismatch) and rugby draw probability:
   $$\text{closeness} = 1 - |2 p_H^{\text{raw}} - 1|$$
   $$p_D = \text{clamp}\big(0.042 \times (0.4 + 1.3 \times \text{closeness}),\; 0.02,\; 0.08\big)$$
3. Three-way baseline probabilities:
   $$p_H = (1 - p_D) \cdot p_H^{\text{raw}}, \qquad p_A = (1 - p_D) \cdot (1 - p_H^{\text{raw}})$$
4. Convert to decimal odds with bookmaker overround (`1.055`):
   $$\text{MarketOdds}_H = \frac{1}{p_H \times 1.055}, \qquad \text{MarketOdds}_D = \frac{1}{p_D \times 1.055}, \qquad \text{MarketOdds}_A = \frac{1}{p_A \times 1.055}$$

**Worked Example (Newcastle `1441.1` vs Bath `1536.6`):**
- $p_H^{\text{raw}} = 0.432 \implies \text{closeness} = 0.864 \implies p_D \approx 0.064$
- $p_H = 0.936 \times 0.432 = 0.404$, $p_A = 0.936 \times 0.568 = 0.532$
- $\text{MarketOdds}_H = 1 / (0.404 \times 1.055) \approx \mathbf{2.34}$
- $\text{MarketOdds}_D = 1 / (0.064 \times 1.055) \approx \mathbf{14.81}$
- $\text{MarketOdds}_A = 1 / (0.532 \times 1.055) \approx \mathbf{1.78}$
- Notice that $1/2.34 + 1/14.81 + 1/1.78 = 105.7\%$ (the extra ~5.5% is the bookmaker's built-in margin).

#### B. Fair Odds (H/A) (Table Column 4)
**Fair Odds** are the **zero-margin** break-even decimal odds implied purely by a specific ML model's own probabilities:
$$\text{FairOdds}_H = \frac{1}{\max(0.02,\; p_H^{\text{model}})}, \qquad \text{FairOdds}_A = \frac{1}{\max(0.02,\; p_A^{\text{model}})}$$

| Comparison | Meaning |
|---|---|
| `Fair Odds < Market Odds` (e.g., Fair `1.65` vs Market `1.78`) | The model thinks this team is **more likely to win** than the market price implies (**positive Value Edge**). |
| `Fair Odds = Market Odds` | The model agrees exactly with the market price (zero edge). |
| `Fair Odds > Market Odds` (e.g., Fair `2.45` vs Market `2.34`) | The market price is too short relative to the model's probability (**negative Value Edge** — no value). |

---

### 2.2 H / D / A Prob (Three-Way Outcome Probabilities)

Each trained ML model first estimates a binary Home win probability $p \in [0.015, 0.985]$ from its pre-match features (Elo & Glicko gaps, rolling 5-match normalized squad scores, points/tries differentials, recent win rate, H2H record, rest days, form momentum, and national/club tier).

Because rugby union draws happen roughly **2%–5%** of the time and occur much more often when two teams are closely matched, `python/ml_engine.py` converts $p$ into a three-way distribution summing to `100%`:

$$\text{closeness} = 1 - |2p - 1|$$
$$p_D = \text{clamp}\big(\text{draw\_base} \times (0.35 + 1.35 \times \text{closeness}),\; 0.01,\; 0.09\big)$$
$$p_H = (1 - p_D) \cdot p, \qquad p_A = (1 - p_D) \cdot (1 - p)$$

**Examples (with default `draw_base = 0.04`):**
- **Evenly matched clash ($p = 0.52$):** `closeness = 0.96` $\implies p_D \approx 6.6\%$, $p_H \approx 48.6\%$, $p_A \approx 44.8\%$ → displayed as **`49% / 7% / 45%`**.
- **Clear favorite ($p = 0.80$):** `closeness = 0.40` $\implies p_D \approx 3.6\%$, $p_H \approx 77.1\%$, $p_A \approx 19.3\%$ → displayed as **`77% / 4% / 19%`**.

---

### 2.3 Pred Score (Predicted Scoreline)

Each model outputs an expected integer full-time scoreline (`Home – Away`, clamped between `3` and `68` points):

- **Rating, Linear, Tree, Neural & Ensemble Models** estimate an expected Home-minus-Away point margin (`pred_margin`) and center it around rugby union's historical baseline average of `22.5` points per team:
  $$\text{Score}_H = \text{round}\big(22.5 + \tfrac{1}{2}\text{pred\_margin}\big), \qquad \text{Score}_A = \text{round}\big(22.5 - \tfrac{1}{2}\text{pred\_margin}\big)$$
  - *Example:* If Logistic Regression projects a `+11.0` point Home margin, it predicts **`28–17`**.
- **Dixon-Coles Bivariate Poisson** computes each side's scoring rate directly from exponentially smoothed attacking and defensive points-per-game rates adjusted by league average (`league_avg`) and `home_boost`:
  $$\lambda_H = \frac{\text{Atk}_H \times \text{Def}_A}{\text{league\_avg}} \cdot \sqrt{\text{home\_boost}}, \qquad \lambda_A = \frac{\text{Atk}_A \times \text{Def}_H}{\text{league\_avg}} \Big/ \sqrt{\text{home\_boost}}$$
  - *Example:* A high-scoring Home side ($\text{Atk}_H = 31.0$) hosting a leaky defense ($\text{Def}_A = 27.5$) produces a higher-scoring scoreline such as **`36–19`** rather than being anchored symmetrically around `22.5`.
- **Model Consensus Score** (Hero Card): The rounded mean of all currently selected models in the toggle bar.

---

### 2.4 Value Edge (%)

**Value Edge** quantifies the expected percentage return per unit staked if a model's predicted probabilities are accurate and you bet at the listed **Implied Market Odds**:

$$\text{Edge}_H = \big(p_H^{\text{model}} \times \text{MarketOdds}_H - 1\big) \times 100\%$$
$$\text{Edge}_A = \big(p_A^{\text{model}} \times \text{MarketOdds}_A - 1\big) \times 100\%$$

The table automatically shows whichever side (`Home` or `Away`) has the larger edge. Positive edges are highlighted in **gold**; zero or negative edges appear in muted grey.

#### Worked Value Edge Examples

1. **Positive Value Edge (Model spots underpriced favorite):**
   - Market Odds for Bath Away = `1.78` (implies `56.2%` break-even probability).
   - Dixon-Coles Poisson gives Bath $p_A = 0.68$ (`68%`, Fair Odds `1.47`).
   - $\text{Edge}_A = (0.68 \times 1.78 - 1) \times 100\% = (1.2104 - 1) \times 100\% = \mathbf{+21.0\%}$ → shown in gold as **`BAT +21.0%`**.
   - *Interpretation:* In the long run, if Bath truly wins 68% of the time at `1.78` odds, every 100 units wagered has an expected profit of `+21.0` units.

2. **Negative Value Edge (No value on either side due to bookmaker margin):**
   - Market Odds: Home `2.34`, Away `1.78`.
   - Elo Dynamic predicts $p_H = 0.42$ (`42%`) and $p_A = 0.51$ (`51%`).
   - $\text{Edge}_H = (0.42 \times 2.34 - 1) \times 100\% = \mathbf{-1.7\%}$
   - $\text{Edge}_A = (0.51 \times 1.78 - 1) \times 100\% = \mathbf{-9.2\%}$
   - The table displays the less negative side (**`NEW -1.7%`**) in muted grey, signaling that neither side beats the bookmaker overround.

> **Connection to ML Studio's Simulated ROI:** During historical backtesting, the Python engine simulates a 100-unit bankroll and places a flat **5-unit stake** only on test matches where `Edge > +4.0%`, then computes `ROI = ((FinalBankroll - 100) / TotalStaked) × 100%`.

---

### 2.5 Confidence (%) — Shannon-Brier Decision Certainty

**Confidence** measures how decisively a model separates the Home and Away sides on a `1%` to `99%` scale, penalized for draw probability—rather than simply repeating the larger win probability from the `H / D / A` column.

1. Normalize the winning side's share of decisive outcomes:
   $$q = \frac{\max(p_H, p_A)}{p_H + p_A} \in [0.5,\; 1.0)$$
2. Compute normalized binary Shannon entropy $H_2(q)$ (`1.0` at 50/50 toss-up, `0.0` at 100/0 certainty):
   $$H_2(q) = -\frac{q \ln(q) + (1 - q)\ln(1 - q)}{\ln(2)}$$
3. Combine margin separation ($2q - 1$) with entropy certainty ($\sqrt{1 - H_2(q)}$) and discount by draw likelihood $(1 - p_D)$:
   $$\text{Confidence} = (1 - p_D) \times \left(\frac{(2q - 1) + \sqrt{1 - H_2(q)}}{2}\right) \times 100\%$$

#### Quick Interpretation Scale

| Predicted H / D / A Prob | Confidence % | Interpretation |
|---|---|---|
| `48% / 5% / 47%` | **~1%–3%** | Pure coin flip — minimal statistical separation |
| `54% / 6% / 40%` | **~13%** | Slight lean — marginal edge |
| `60% / 5% / 35%` | **~23%** | Mild favorite — upset still very plausible |
| `68% / 4% / 28%` | **~37%** | Solid favorite |
| `75% / 3% / 22%` | **~50%** | Clear favorite |
| `85% / 2% / 13%` | **~69%** | Strong favorite |
| `91% / 2% / 7%` | **~81%** | Overwhelming mismatch |

---

## 3. ML Studio Performance Metrics & Auto-Optimization Reference

All 11 Python prediction models in **ML Studio** (`Elo Dynamic`, `Glicko-2`, `Dixon-Coles Poisson`, `L2 Logistic Regression`, `Ridge Point-Spread`, `Gaussian Naive Bayes`, `CART Decision Tree`, `Random Forest`, `Gradient Boosted Trees`, `MLP Neural Network`, and `Stacked Meta-Ensemble`) are evaluated on a strict **chronological Train / Test split**:

- **Out-of-Sample Accuracy (%):** Share of decisive (non-draw) unseen future test matches where the predicted winner won.
- **ROC-AUC (`0.500`–`1.000`):** Ranking discrimination; probability that a true Home win received a higher predicted Home probability than a true Away win.
- **Brier Score (`0.000`–`0.250`, lower is better):** Mean squared error between predicted probabilities and actual outcomes (`0.250` = uninformative 50/50 guessing).
- **Log-Loss (lower is better):** Cross-entropy penalty across Home/Draw/Away probabilities; heavily penalizes confident wrong predictions.
- **Spread MAE (points, lower is better):** Mean absolute difference between predicted and actual point margins.
- **Simulated ROI (%):** Net return over total staked units on simulated flat 5-unit bets where expected Value Edge exceeded `+4%`.
- **Auto-Optimize Hyperparameters:** Searches candidate hyperparameters strictly inside an **inner 75% / 25% chronological validation split** of the training partition (optimizing your chosen objective: `Log-Loss`, `Brier Score`, `ROC-AUC`, or `Accuracy`), leaving the final held-out test set completely untouched until final evaluation.
