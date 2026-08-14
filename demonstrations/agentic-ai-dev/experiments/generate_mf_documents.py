"""Generate a synthetic mutual fund product-document corpus as PDF factsheets.

Produces 12 fund factsheets into ``data/mf_documents/`` plus a ``catalog.json``
sidecar holding per-fund metadata. Output is fully deterministic (fixed seed)
and requires no network access or API keys, so the corpus is reproducible
across machines and safe to regenerate at any time.

The documents are fictional. They exist to exercise semantic and similarity
retrieval, not to describe real schemes.

Usage:
    python experiments/generate_mf_documents.py
    python experiments/generate_mf_documents.py --force
"""

from __future__ import annotations

import argparse
import json
import random
from dataclasses import asdict, dataclass, field
from datetime import date
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_JUSTIFY
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

SEED = 20260814
PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = PROJECT_ROOT / "data" / "mf_documents"
CATALOG_PATH = OUTPUT_DIR / "catalog.json"

BRAND = colors.HexColor("#1F3A5F")
ACCENT = colors.HexColor("#E8EEF6")
MUTED = colors.HexColor("#5A6C7F")

# --------------------------------------------------------------------------
# Fund definitions -- 12 schemes across equity / debt / hybrid / index so that
# both semantic search and "find me something similar" have real signal.
# --------------------------------------------------------------------------


@dataclass
class Fund:
    fund_id: str
    fund_name: str
    amc: str
    category: str
    sub_category: str
    risk_level: str
    benchmark: str
    fund_manager: str
    inception: str
    objective: str
    strategy: str
    holdings: list[tuple[str, float]]
    sectors: list[tuple[str, float]]
    nav: float = 0.0
    aum_cr: float = 0.0
    expense_ratio: float = 0.0
    exit_load: str = ""
    min_sip: int = 500
    min_lumpsum: int = 5000
    returns: dict[str, dict[str, float]] = field(default_factory=dict)


FUNDS: list[Fund] = [
    Fund(
        fund_id="MF001",
        fund_name="Meridian Bluechip Equity Fund",
        amc="Meridian Asset Management",
        category="Equity",
        sub_category="Large Cap",
        risk_level="Very High",
        benchmark="NIFTY 100 TRI",
        fund_manager="Priya Narayan",
        inception="2011-06-15",
        objective=(
            "To generate long-term capital appreciation by investing predominantly in "
            "equity and equity-related instruments of large capitalisation companies "
            "with established business franchises, durable competitive advantages and "
            "consistent free cash flow generation."
        ),
        strategy=(
            "The scheme runs a concentrated portfolio of 35-45 large cap names selected "
            "through a bottom-up process that screens for return on capital employed, "
            "balance-sheet strength and management quality. Sector deviations against "
            "the benchmark are capped at 500 basis points, keeping active risk moderate "
            "while allowing for meaningful stock-level alpha."
        ),
        holdings=[
            ("HDFC Bank Ltd", 8.4), ("Reliance Industries Ltd", 7.9),
            ("ICICI Bank Ltd", 6.8), ("Infosys Ltd", 5.7),
            ("Larsen & Toubro Ltd", 4.9), ("Tata Consultancy Services Ltd", 4.4),
            ("Bharti Airtel Ltd", 3.9), ("Axis Bank Ltd", 3.5),
            ("Hindustan Unilever Ltd", 3.2), ("State Bank of India", 3.0),
        ],
        sectors=[
            ("Financial Services", 32.4), ("Information Technology", 14.8),
            ("Oil, Gas & Consumable Fuels", 10.2), ("Consumer Goods", 9.6),
            ("Capital Goods", 8.1), ("Telecommunication", 6.3),
            ("Automobile", 5.7), ("Healthcare", 5.1), ("Others", 7.8),
        ],
    ),
    Fund(
        fund_id="MF002",
        fund_name="Meridian Emerging Midcap Fund",
        amc="Meridian Asset Management",
        category="Equity",
        sub_category="Mid Cap",
        risk_level="Very High",
        benchmark="NIFTY Midcap 150 TRI",
        fund_manager="Arun Balakrishnan",
        inception="2013-09-02",
        objective=(
            "To achieve long-term capital growth by investing at least 65 percent of net "
            "assets in equity and equity-related securities of mid capitalisation "
            "companies that are scaling from regional to national leadership."
        ),
        strategy=(
            "The portfolio targets businesses in the earnings-acceleration phase, where "
            "revenue growth is compounding faster than the broader market and operating "
            "leverage is beginning to show. Position sizing is deliberately diversified "
            "across 55-70 holdings to contain the higher idiosyncratic risk inherent to "
            "the mid cap segment."
        ),
        holdings=[
            ("Persistent Systems Ltd", 4.1), ("Cummins India Ltd", 3.8),
            ("Federal Bank Ltd", 3.6), ("Supreme Industries Ltd", 3.4),
            ("Coforge Ltd", 3.2), ("Max Healthcare Institute Ltd", 3.1),
            ("Astral Ltd", 2.9), ("Polycab India Ltd", 2.8),
            ("Voltas Ltd", 2.6), ("AU Small Finance Bank Ltd", 2.5),
        ],
        sectors=[
            ("Capital Goods", 18.9), ("Financial Services", 17.2),
            ("Information Technology", 13.4), ("Healthcare", 11.6),
            ("Chemicals", 9.3), ("Consumer Durables", 8.7),
            ("Automobile", 7.4), ("Construction", 5.9), ("Others", 7.6),
        ],
    ),
    Fund(
        fund_id="MF003",
        fund_name="Meridian Small Cap Discovery Fund",
        amc="Meridian Asset Management",
        category="Equity",
        sub_category="Small Cap",
        risk_level="Very High",
        benchmark="NIFTY Smallcap 250 TRI",
        fund_manager="Kavitha Raghunathan",
        inception="2016-01-11",
        objective=(
            "To generate superior long-term returns by investing predominantly in equity "
            "and equity-related instruments of small capitalisation companies that are "
            "under-researched and trading below intrinsic value."
        ),
        strategy=(
            "Ideas are sourced through primary channel checks and plant visits rather "
            "than sell-side research. The scheme accepts elevated drawdown risk and "
            "illiquidity in exchange for a longer holding period; investors are advised "
            "a minimum horizon of seven years. A cash buffer of up to 8 percent is "
            "maintained to fund redemptions without forced selling."
        ),
        holdings=[
            ("Cera Sanitaryware Ltd", 3.3), ("Elantas Beck India Ltd", 3.1),
            ("Ratnamani Metals & Tubes Ltd", 3.0), ("Carborundum Universal Ltd", 2.8),
            ("Fine Organic Industries Ltd", 2.7), ("Kirloskar Pneumatic Co Ltd", 2.6),
            ("Garware Technical Fibres Ltd", 2.4), ("Rolex Rings Ltd", 2.3),
            ("Sansera Engineering Ltd", 2.2), ("VST Industries Ltd", 2.1),
        ],
        sectors=[
            ("Capital Goods", 22.6), ("Chemicals", 15.4),
            ("Consumer Durables", 11.8), ("Automobile", 10.3),
            ("Textiles", 7.9), ("Metals & Mining", 7.2),
            ("Financial Services", 6.8), ("Healthcare", 6.1), ("Others", 11.9),
        ],
    ),
    Fund(
        fund_id="MF004",
        fund_name="Meridian Flexi Cap Advantage Fund",
        amc="Meridian Asset Management",
        category="Equity",
        sub_category="Flexi Cap",
        risk_level="Very High",
        benchmark="NIFTY 500 TRI",
        fund_manager="Priya Narayan",
        inception="2014-04-28",
        objective=(
            "To provide long-term capital appreciation through a dynamically managed "
            "portfolio of equity and equity-related instruments spanning large, mid and "
            "small capitalisation companies without any market-cap constraint."
        ),
        strategy=(
            "Market-cap allocation is a live decision rather than a fixed mandate. The "
            "manager shifts weight toward large caps when the mid and small cap premium "
            "over long-run averages becomes stretched, and rotates back when valuations "
            "normalise. This gives the scheme a defensive tilt late in a cycle and an "
            "offensive tilt early in one."
        ),
        holdings=[
            ("ICICI Bank Ltd", 6.2), ("Reliance Industries Ltd", 5.4),
            ("Infosys Ltd", 4.6), ("Bharti Airtel Ltd", 4.1),
            ("Persistent Systems Ltd", 3.4), ("Cummins India Ltd", 3.1),
            ("Titan Company Ltd", 2.9), ("Sun Pharmaceutical Industries Ltd", 2.8),
            ("Trent Ltd", 2.6), ("Bajaj Finance Ltd", 2.5),
        ],
        sectors=[
            ("Financial Services", 26.1), ("Information Technology", 14.2),
            ("Consumer Goods", 11.7), ("Capital Goods", 10.4),
            ("Healthcare", 8.9), ("Oil, Gas & Consumable Fuels", 7.3),
            ("Automobile", 6.6), ("Telecommunication", 5.8), ("Others", 9.0),
        ],
    ),
    Fund(
        fund_id="MF005",
        fund_name="Meridian Liquid Fund",
        amc="Meridian Asset Management",
        category="Debt",
        sub_category="Liquid",
        risk_level="Low to Moderate",
        benchmark="NIFTY Liquid Index A-I",
        fund_manager="Sundar Venkataraman",
        inception="2009-03-30",
        objective=(
            "To provide a high level of liquidity together with reasonable returns "
            "commensurate with low risk, through investment in money market and debt "
            "instruments with residual maturity of up to 91 days."
        ),
        strategy=(
            "The scheme is used primarily as a treasury and parking vehicle. Credit "
            "exposure is restricted to sovereign, quasi-sovereign and AAA-rated issuers, "
            "and the portfolio is held close to fully invested in instruments maturing "
            "within 60 days. Interest-rate risk is negligible given the short duration."
        ),
        holdings=[
            ("91-Day Treasury Bill", 18.6), ("Reliance Industries CP", 8.4),
            ("HDFC Bank CD", 7.9), ("ICICI Bank CD", 7.2),
            ("Axis Bank CD", 6.8), ("LIC Housing Finance CP", 6.1),
            ("Kotak Mahindra Bank CD", 5.7), ("SIDBI CP", 5.2),
            ("NABARD CP", 4.8), ("Tri-Party Repo", 4.3),
        ],
        sectors=[
            ("Treasury Bills", 24.3), ("Certificates of Deposit", 31.6),
            ("Commercial Paper", 29.8), ("Tri-Party Repo & Cash", 14.3),
        ],
    ),
    Fund(
        fund_id="MF006",
        fund_name="Meridian Short Duration Bond Fund",
        amc="Meridian Asset Management",
        category="Debt",
        sub_category="Short Duration",
        risk_level="Moderate",
        benchmark="NIFTY Short Duration Debt Index A-II",
        fund_manager="Sundar Venkataraman",
        inception="2012-07-19",
        objective=(
            "To generate income and capital appreciation by investing in a portfolio of "
            "debt and money market instruments such that the Macaulay duration of the "
            "portfolio remains between one and three years."
        ),
        strategy=(
            "The scheme runs an accrual-led strategy with a modest duration overlay. "
            "Roughly three quarters of the book sits in AAA corporate bonds and PSU "
            "paper held to maturity, while the remainder is actively traded in "
            "government securities to capture movements at the short end of the curve."
        ),
        holdings=[
            ("7.26% GOI 2033", 9.8), ("REC Ltd 7.71% 2027", 7.4),
            ("Power Finance Corp 7.65% 2027", 6.9), ("NABARD 7.55% 2026", 6.3),
            ("HDFC Bank 7.80% 2028", 5.8), ("LIC Housing Finance 7.62% 2027", 5.4),
            ("Small Industries Dev Bank 7.58% 2026", 4.9),
            ("Indian Railway Finance Corp 7.49% 2028", 4.6),
            ("Bajaj Finance 7.85% 2027", 4.2), ("State Government Loan 2028", 3.9),
        ],
        sectors=[
            ("AAA Corporate Bonds", 42.7), ("PSU & PFI Bonds", 24.1),
            ("Government Securities", 18.6), ("State Development Loans", 8.4),
            ("Cash & Equivalents", 6.2),
        ],
    ),
    Fund(
        fund_id="MF007",
        fund_name="Meridian Corporate Bond Fund",
        amc="Meridian Asset Management",
        category="Debt",
        sub_category="Corporate Bond",
        risk_level="Moderate",
        benchmark="NIFTY Corporate Bond Index A-II",
        fund_manager="Neha Deshpande",
        inception="2015-11-05",
        objective=(
            "To generate regular income by investing predominantly in AA+ and above "
            "rated corporate bonds, while maintaining a high standard of portfolio "
            "credit quality and adequate liquidity."
        ),
        strategy=(
            "At least 80 percent of net assets are invested in the highest-rated "
            "corporate credit. The scheme deliberately avoids credit migration as a "
            "return driver: no exposure is taken below AA+, and single-issuer "
            "concentration is capped at 8 percent. Duration is managed in a band of two "
            "to four years depending on the shape of the yield curve."
        ),
        holdings=[
            ("HDFC Bank 7.95% 2030", 7.8), ("REC Ltd 7.88% 2031", 7.1),
            ("Power Grid Corp 7.72% 2030", 6.6), ("NHAI 7.69% 2031", 6.2),
            ("Reliance Industries 7.79% 2032", 5.9),
            ("Larsen & Toubro 7.84% 2029", 5.4),
            ("Indian Oil Corp 7.66% 2030", 5.1), ("NTPC Ltd 7.74% 2031", 4.8),
            ("Tata Capital 8.05% 2029", 4.4), ("Bajaj Housing Finance 7.92% 2030", 4.1),
        ],
        sectors=[
            ("AAA Corporate Bonds", 58.3), ("PSU & PFI Bonds", 22.7),
            ("AA+ Corporate Bonds", 9.8), ("Government Securities", 5.4),
            ("Cash & Equivalents", 3.8),
        ],
    ),
    Fund(
        fund_id="MF008",
        fund_name="Meridian Gilt Fund",
        amc="Meridian Asset Management",
        category="Debt",
        sub_category="Gilt",
        risk_level="Moderate",
        benchmark="NIFTY All Duration G-Sec Index",
        fund_manager="Neha Deshpande",
        inception="2010-08-23",
        objective=(
            "To generate returns through investments in sovereign securities issued by "
            "the Central Government and State Governments, carrying no credit risk but "
            "meaningful interest-rate risk."
        ),
        strategy=(
            "The scheme takes active duration positions based on the manager's view of "
            "the policy rate cycle, inflation trajectory and government borrowing "
            "programme. Portfolio duration has ranged between three and twelve years "
            "historically. Because there is no credit risk, virtually all return "
            "volatility comes from rate movements, which makes the scheme suitable only "
            "for investors who can tolerate mark-to-market swings."
        ),
        holdings=[
            ("7.18% GOI 2037", 16.4), ("7.26% GOI 2033", 14.8),
            ("7.30% GOI 2053", 12.1), ("7.10% GOI 2029", 10.6),
            ("Maharashtra SDL 2035", 8.3), ("7.34% GOI 2064", 7.9),
            ("Gujarat SDL 2034", 6.4), ("Tamil Nadu SDL 2033", 5.8),
            ("6.99% GOI 2026", 5.2), ("Karnataka SDL 2036", 4.7),
        ],
        sectors=[
            ("Central Government Securities", 67.0),
            ("State Development Loans", 25.2),
            ("Tri-Party Repo & Cash", 7.8),
        ],
    ),
    Fund(
        fund_id="MF009",
        fund_name="Meridian Balanced Advantage Fund",
        amc="Meridian Asset Management",
        category="Hybrid",
        sub_category="Balanced Advantage",
        risk_level="High",
        benchmark="NIFTY 50 Hybrid Composite Debt 50:50 Index",
        fund_manager="Arun Balakrishnan",
        inception="2017-02-14",
        objective=(
            "To provide capital appreciation and income by dynamically managing the "
            "allocation between equity and debt based on prevailing market valuations."
        ),
        strategy=(
            "Net equity exposure is driven by an in-house model that blends trailing "
            "price-to-earnings, price-to-book and bond-equity yield ratio signals. Gross "
            "equity is maintained above 65 percent at all times so that the scheme "
            "retains equity taxation treatment, with the unhedged portion varying "
            "between 30 and 80 percent. The debt sleeve is short duration and high "
            "quality, acting as ballast rather than a return driver."
        ),
        holdings=[
            ("HDFC Bank Ltd", 5.9), ("Reliance Industries Ltd", 5.1),
            ("ICICI Bank Ltd", 4.7), ("7.26% GOI 2033", 4.3),
            ("Infosys Ltd", 3.8), ("REC Ltd 7.71% 2027", 3.4),
            ("Larsen & Toubro Ltd", 3.1), ("Bharti Airtel Ltd", 2.9),
            ("NABARD 7.55% 2026", 2.7), ("Tata Consultancy Services Ltd", 2.5),
        ],
        sectors=[
            ("Equity - Financial Services", 20.8),
            ("Equity - Information Technology", 9.4),
            ("Equity - Consumer & Others", 24.6),
            ("Debt - AAA Corporate", 18.7),
            ("Debt - Government Securities", 14.2),
            ("Derivatives & Cash", 12.3),
        ],
    ),
    Fund(
        fund_id="MF010",
        fund_name="Meridian Aggressive Hybrid Fund",
        amc="Meridian Asset Management",
        category="Hybrid",
        sub_category="Aggressive Hybrid",
        risk_level="Very High",
        benchmark="CRISIL Hybrid 35+65 Aggressive Index",
        fund_manager="Kavitha Raghunathan",
        inception="2013-01-08",
        objective=(
            "To generate long-term capital appreciation along with current income by "
            "investing 65 to 80 percent of net assets in equity and the balance in debt "
            "and money market instruments."
        ),
        strategy=(
            "The equity sleeve mirrors a multi-cap approach with a bias toward large and "
            "upper-mid cap quality names, while the debt sleeve is run conservatively at "
            "two to three years duration. The fixed allocation band means the scheme "
            "does not attempt to time the market; it offers a structurally equity-heavy "
            "profile with a permanent debt cushion."
        ),
        holdings=[
            ("HDFC Bank Ltd", 6.8), ("ICICI Bank Ltd", 5.9),
            ("Reliance Industries Ltd", 5.2), ("Infosys Ltd", 4.4),
            ("Larsen & Toubro Ltd", 3.8), ("Bharti Airtel Ltd", 3.4),
            ("Power Finance Corp 7.65% 2027", 3.2),
            ("Sun Pharmaceutical Industries Ltd", 2.9),
            ("7.10% GOI 2029", 2.7), ("Titan Company Ltd", 2.5),
        ],
        sectors=[
            ("Equity - Financial Services", 24.3),
            ("Equity - Information Technology", 11.7),
            ("Equity - Capital Goods", 9.2),
            ("Equity - Consumer & Others", 27.6),
            ("Debt - AAA Corporate", 15.4),
            ("Debt - Government Securities", 8.1),
            ("Cash & Equivalents", 3.7),
        ],
    ),
    Fund(
        fund_id="MF011",
        fund_name="Meridian Nifty 50 Index Fund",
        amc="Meridian Asset Management",
        category="Index",
        sub_category="Large Cap Index",
        risk_level="Very High",
        benchmark="NIFTY 50 TRI",
        fund_manager="Rohit Menon",
        inception="2018-05-21",
        objective=(
            "To provide returns that closely correspond, before expenses, to the total "
            "return of the NIFTY 50 Index, subject to tracking error."
        ),
        strategy=(
            "The scheme follows a full-replication passive strategy, holding all 50 "
            "constituents at their index weights. There is no attempt at stock "
            "selection or sector rotation. Tracking difference is managed through "
            "same-day rebalancing on index reconstitution and careful handling of "
            "dividend reinvestment and cash drag. Annualised tracking error has "
            "remained below 0.15 percent."
        ),
        holdings=[
            ("HDFC Bank Ltd", 12.1), ("Reliance Industries Ltd", 9.3),
            ("ICICI Bank Ltd", 8.2), ("Infosys Ltd", 5.6),
            ("Bharti Airtel Ltd", 4.4), ("Larsen & Toubro Ltd", 4.1),
            ("Tata Consultancy Services Ltd", 3.8), ("ITC Ltd", 3.6),
            ("Axis Bank Ltd", 3.2), ("State Bank of India", 3.0),
        ],
        sectors=[
            ("Financial Services", 36.8), ("Information Technology", 13.2),
            ("Oil, Gas & Consumable Fuels", 11.4), ("Consumer Goods", 9.7),
            ("Automobile", 7.1), ("Capital Goods", 5.4),
            ("Healthcare", 4.6), ("Telecommunication", 4.4), ("Others", 7.4),
        ],
    ),
    Fund(
        fund_id="MF012",
        fund_name="Meridian Nifty Next 50 Index Fund",
        amc="Meridian Asset Management",
        category="Index",
        sub_category="Large Cap Index",
        risk_level="Very High",
        benchmark="NIFTY Next 50 TRI",
        fund_manager="Rohit Menon",
        inception="2019-10-09",
        objective=(
            "To provide returns that closely correspond, before expenses, to the total "
            "return of the NIFTY Next 50 Index, subject to tracking error."
        ),
        strategy=(
            "A full-replication passive scheme covering the 50 companies ranked "
            "immediately below the NIFTY 50 by free-float market capitalisation. This "
            "segment is the natural feeder pool for the headline index and is "
            "structurally more volatile, with higher sector concentration in consumer, "
            "capital goods and public sector undertakings. Investors should expect "
            "wider drawdowns than a NIFTY 50 tracker."
        ),
        holdings=[
            ("Trent Ltd", 4.6), ("Vedanta Ltd", 3.9),
            ("Interglobe Aviation Ltd", 3.7), ("Divi's Laboratories Ltd", 3.4),
            ("Jio Financial Services Ltd", 3.2), ("Bharat Electronics Ltd", 3.1),
            ("Godrej Consumer Products Ltd", 2.9), ("TVS Motor Company Ltd", 2.8),
            ("Cholamandalam Investment & Finance Ltd", 2.7), ("Zomato Ltd", 2.6),
        ],
        sectors=[
            ("Financial Services", 21.6), ("Consumer Goods", 16.3),
            ("Capital Goods", 12.8), ("Healthcare", 11.4),
            ("Metals & Mining", 8.7), ("Automobile", 8.2),
            ("Services", 7.9), ("Chemicals", 5.3), ("Others", 7.8),
        ],
    ),
]

# --------------------------------------------------------------------------
# Deterministic numeric fill-in
# --------------------------------------------------------------------------

# Plausible ranges per category: (nav, aum_cr, expense_ratio, return_mean, return_sd)
CATEGORY_PROFILE = {
    "Equity": ((45.0, 320.0), (2_500, 28_000), (0.62, 1.85), 15.5, 7.0),
    "Debt": ((18.0, 46.0), (1_800, 42_000), (0.18, 0.72), 7.1, 1.3),
    "Hybrid": ((22.0, 88.0), (1_200, 19_000), (0.55, 1.42), 11.8, 4.0),
    "Index": ((14.0, 38.0), (900, 15_000), (0.08, 0.32), 14.2, 6.4),
}

EXIT_LOAD = {
    "Equity": "1.00% if redeemed within 365 days of allotment; Nil thereafter.",
    "Debt": "Nil.",
    "Hybrid": "1.00% if redeemed within 365 days of allotment; Nil thereafter.",
    "Index": "Nil.",
}

# Liquid funds carry their own graded exit load, per SEBI norms.
LIQUID_EXIT_LOAD = (
    "Graded exit load applies for redemptions within 7 days of allotment, ranging "
    "from 0.0070% on day 1 to 0.0045% on day 6. Nil from day 7 onwards."
)


def _fill_numbers(rng: random.Random) -> None:
    """Populate the derived numeric fields on every fund, deterministically."""
    today = date(2026, 6, 30)
    for fund in FUNDS:
        (nav_lo, nav_hi), (aum_lo, aum_hi), (er_lo, er_hi), mean, sd = CATEGORY_PROFILE[
            fund.category
        ]
        fund.nav = round(rng.uniform(nav_lo, nav_hi), 2)
        fund.aum_cr = round(rng.uniform(aum_lo, aum_hi), 1)
        fund.expense_ratio = round(rng.uniform(er_lo, er_hi), 2)
        fund.exit_load = (
            LIQUID_EXIT_LOAD if fund.sub_category == "Liquid" else EXIT_LOAD[fund.category]
        )
        fund.min_sip = rng.choice([100, 500, 1000])
        fund.min_lumpsum = rng.choice([1000, 5000, 10000])

        years_live = (today - date.fromisoformat(fund.inception)).days / 365.25
        for period in ("1Y", "3Y", "5Y", "Since Inception"):
            if period == "5Y" and years_live < 5:
                continue
            if period == "3Y" and years_live < 3:
                continue
            # Longer windows are smoother: shrink dispersion as the window widens.
            damping = {"1Y": 1.0, "3Y": 0.55, "5Y": 0.4, "Since Inception": 0.3}[period]
            scheme = round(rng.gauss(mean, sd * damping), 2)
            # Index funds track tightly; active funds diverge more.
            is_index = fund.category == "Index"
            gap_sd = 0.18 if is_index else 2.4
            bench = round(scheme - rng.gauss(-0.25 if is_index else 0.9, gap_sd), 2)
            fund.returns[period] = {"scheme": scheme, "benchmark": bench}


# --------------------------------------------------------------------------
# PDF rendering
# --------------------------------------------------------------------------


def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "FundTitle", parent=base["Title"], fontSize=17, leading=21,
            textColor=BRAND, alignment=0, spaceAfter=2,
        ),
        "subtitle": ParagraphStyle(
            "FundSubtitle", parent=base["Normal"], fontSize=9.5, leading=13,
            textColor=MUTED, spaceAfter=10,
        ),
        "h2": ParagraphStyle(
            "SectionHeading", parent=base["Heading2"], fontSize=12, leading=15,
            textColor=BRAND, spaceBefore=12, spaceAfter=5,
        ),
        "body": ParagraphStyle(
            "BodyJustified", parent=base["Normal"], fontSize=9.5, leading=14,
            alignment=TA_JUSTIFY, spaceAfter=6,
        ),
        "small": ParagraphStyle(
            "SmallMuted", parent=base["Normal"], fontSize=8, leading=11, textColor=MUTED,
        ),
    }


def _table(data: list[list[str]], widths: list[float], *, align_right_from: int = 1) -> Table:
    tbl = Table(data, colWidths=widths, hAlign="LEFT")
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), BRAND),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#C6D2E0")),
        ("ALIGN", (align_right_from, 1), (-1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]
    for row in range(1, len(data)):
        if row % 2 == 0:
            style.append(("BACKGROUND", (0, row), (-1, row), ACCENT))
    tbl.setStyle(TableStyle(style))
    return tbl


def _riskometer_note(risk_level: str) -> str:
    return {
        "Low to Moderate": (
            "Investors understand that their principal will be at low to moderate risk. "
            "Short-term price fluctuation is limited and credit risk is minimal."
        ),
        "Moderate": (
            "Investors understand that their principal will be at moderate risk. Returns "
            "are sensitive to movements in interest rates and, to a lesser extent, to "
            "credit spread changes."
        ),
        "High": (
            "Investors understand that their principal will be at high risk. The scheme "
            "carries meaningful equity exposure and can experience material drawdowns in "
            "falling markets."
        ),
        "Very High": (
            "Investors understand that their principal will be at very high risk. The "
            "scheme is predominantly exposed to equity markets and short-term losses of "
            "30 percent or more are possible during market corrections."
        ),
    }[risk_level]


def _build_story(fund: Fund, st: dict[str, ParagraphStyle]) -> list:
    width = A4[0] - 36 * mm  # usable width inside the margins
    story: list = []

    story.append(Paragraph(fund.fund_name, st["title"]))
    story.append(
        Paragraph(
            f"{fund.amc} &nbsp;|&nbsp; {fund.category} - "
            f"{fund.sub_category} &nbsp;|&nbsp; Factsheet as on 30 June 2026",
            st["subtitle"],
        )
    )

    story.append(Paragraph("Investment Objective", st["h2"]))
    story.append(Paragraph(fund.objective, st["body"]))

    story.append(Paragraph("Investment Strategy", st["h2"]))
    story.append(Paragraph(fund.strategy, st["body"]))

    story.append(Paragraph("Key Facts", st["h2"]))
    key_facts = [
        ["Attribute", "Value"],
        ["Scheme Code", fund.fund_id],
        ["Category", f"{fund.category} - {fund.sub_category}"],
        ["Net Asset Value (Regular - Growth)", f"INR {fund.nav:,.2f}"],
        ["Assets Under Management", f"INR {fund.aum_cr:,.1f} crore"],
        ["Total Expense Ratio (Regular)", f"{fund.expense_ratio:.2f}%"],
        ["Total Expense Ratio (Direct)", f"{max(fund.expense_ratio - 0.72, 0.05):.2f}%"],
        ["Benchmark", fund.benchmark],
        ["Fund Manager", fund.fund_manager],
        ["Inception Date", date.fromisoformat(fund.inception).strftime("%d %B %Y")],
        ["Minimum SIP Instalment", f"INR {fund.min_sip:,}"],
        ["Minimum Lumpsum Investment", f"INR {fund.min_lumpsum:,}"],
        ["Risk Level (Riskometer)", fund.risk_level],
    ]
    story.append(_table(key_facts, [width * 0.52, width * 0.48]))

    story.append(Paragraph("Performance (CAGR, %)", st["h2"]))
    perf = [["Period", "Scheme", fund.benchmark, "Alpha"]]
    for period, vals in fund.returns.items():
        alpha = vals["scheme"] - vals["benchmark"]
        perf.append(
            [period, f"{vals['scheme']:.2f}", f"{vals['benchmark']:.2f}", f"{alpha:+.2f}"]
        )
    story.append(_table(perf, [width * 0.28, width * 0.20, width * 0.34, width * 0.18]))
    story.append(
        Paragraph(
            "Past performance may or may not be sustained in future and is not a "
            "guarantee of future results. Returns for periods above one year are "
            "compounded annualised; one-year returns are absolute.",
            st["small"],
        )
    )

    story.append(PageBreak())

    story.append(Paragraph("Top 10 Holdings", st["h2"]))
    holdings = [["Instrument", "% of Net Assets"]]
    holdings += [[name, f"{pct:.2f}"] for name, pct in fund.holdings]
    holdings.append(["Total (Top 10)", f"{sum(p for _, p in fund.holdings):.2f}"])
    story.append(_table(holdings, [width * 0.70, width * 0.30]))

    story.append(Paragraph("Portfolio Allocation", st["h2"]))
    sectors = [["Sector / Instrument Class", "% of Net Assets"]]
    sectors += [[name, f"{pct:.2f}"] for name, pct in fund.sectors]
    story.append(_table(sectors, [width * 0.70, width * 0.30]))

    story.append(Paragraph("Risk Profile", st["h2"]))
    story.append(
        Paragraph(
            f"<b>Riskometer reading: {fund.risk_level}.</b> "
            f"{_riskometer_note(fund.risk_level)}",
            st["body"],
        )
    )

    story.append(Paragraph("Fund Manager Commentary", st["h2"]))
    story.append(
        Paragraph(
            f"{fund.fund_manager} has managed this scheme since inception. Over the "
            f"review period the portfolio was positioned in line with the stated "
            f"mandate, with the largest allocation in "
            f"{fund.sectors[0][0].lower()} at {fund.sectors[0][1]:.1f} percent of net "
            f"assets. The manager continues to prioritise portfolio quality over "
            f"short-term momentum and expects the current positioning to be maintained "
            f"into the next quarter, subject to valuation changes.",
            st["body"],
        )
    )

    story.append(Paragraph("Load Structure and Taxation", st["h2"]))
    story.append(Paragraph(f"<b>Exit Load:</b> {fund.exit_load}", st["body"]))
    story.append(Paragraph("<b>Entry Load:</b> Nil.", st["body"]))
    tax = (
        "Units held for more than 12 months qualify as long-term capital assets. "
        "Long-term capital gains above the prescribed exemption are taxed at 12.5 "
        "percent without indexation; short-term capital gains are taxed at 20 percent."
        if fund.category in ("Equity", "Index", "Hybrid")
        else "Capital gains are added to the investor's total income and taxed at the "
        "applicable slab rate, irrespective of the holding period."
    )
    story.append(Paragraph(f"<b>Taxation:</b> {tax}", st["body"]))

    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "<b>Disclaimer.</b> This document is generated for demonstration and "
            "training purposes. The scheme, the asset management company, the fund "
            "manager and all figures presented here are fictional and do not represent "
            "any real investment product. Nothing in this document constitutes "
            "investment advice or an offer to buy or sell any security. Mutual fund "
            "investments are subject to market risks; read all scheme related documents "
            "carefully before investing.",
            st["small"],
        )
    )
    return story


def _render(fund: Fund, out_path: Path, st: dict[str, ParagraphStyle]) -> None:
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=A4,
        leftMargin=18 * mm, rightMargin=18 * mm,
        topMargin=16 * mm, bottomMargin=16 * mm,
        title=f"{fund.fund_name} - Factsheet",
        author=fund.amc,
        subject=f"{fund.category} / {fund.sub_category} scheme factsheet",
    )
    doc.build(_build_story(fund, st))


# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate the MF factsheet corpus.")
    parser.add_argument(
        "--force", action="store_true", help="regenerate even if the corpus already exists"
    )
    args = parser.parse_args()

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    existing = sorted(OUTPUT_DIR.glob("*.pdf"))
    if existing and not args.force:
        print(f"{len(existing)} PDFs already present in {OUTPUT_DIR}. Use --force to regenerate.")
        return 0

    rng = random.Random(SEED)
    _fill_numbers(rng)
    st = _styles()

    catalog = []
    for fund in FUNDS:
        slug = fund.fund_name.lower().replace(" ", "_").replace("'", "")
        out_path = OUTPUT_DIR / f"{fund.fund_id}_{slug}.pdf"
        _render(fund, out_path, st)

        record = asdict(fund)
        # The narrative fields live in the PDF itself; the catalog is metadata only.
        record.pop("objective")
        record.pop("strategy")
        record["holdings"] = [name for name, _ in fund.holdings]
        record["sectors"] = [name for name, _ in fund.sectors]
        record["source_file"] = out_path.name
        record["doc_type"] = "factsheet"
        catalog.append(record)
        print(f"  wrote {out_path.name}")

    CATALOG_PATH.write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    print(f"\n{len(catalog)} factsheets + catalog.json written to {OUTPUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
