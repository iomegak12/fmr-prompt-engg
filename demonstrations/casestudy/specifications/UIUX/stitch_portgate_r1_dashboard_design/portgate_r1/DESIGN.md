---
name: PortGate R1
colors:
  surface: '#f8fafa'
  surface-dim: '#d8dadb'
  surface-bright: '#f8fafa'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f4f4'
  surface-container: '#eceeef'
  surface-container-high: '#e6e8e9'
  surface-container-highest: '#e1e3e3'
  on-surface: '#191c1d'
  on-surface-variant: '#3f484a'
  inverse-surface: '#2e3132'
  inverse-on-surface: '#eff1f1'
  outline: '#6f797a'
  outline-variant: '#bfc8ca'
  surface-tint: '#1f6771'
  primary: '#004851'
  on-primary: '#ffffff'
  primary-container: '#15616b'
  on-primary-container: '#97dae5'
  inverse-primary: '#8fd1dc'
  secondary: '#b12b31'
  on-secondary: '#ffffff'
  secondary-container: '#fc6262'
  on-secondary-container: '#65000d'
  tertiary: '#623510'
  on-tertiary: '#ffffff'
  tertiary-container: '#7e4c25'
  on-tertiary-container: '#ffc298'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#abedf9'
  primary-fixed-dim: '#8fd1dc'
  on-primary-fixed: '#001f24'
  on-primary-fixed-variant: '#004f58'
  secondary-fixed: '#ffdad7'
  secondary-fixed-dim: '#ffb3af'
  on-secondary-fixed: '#410005'
  on-secondary-fixed-variant: '#8f0e1c'
  tertiary-fixed: '#ffdcc5'
  tertiary-fixed-dim: '#fcb888'
  on-tertiary-fixed: '#301400'
  on-tertiary-fixed-variant: '#693b15'
  background: '#f8fafa'
  on-background: '#191c1d'
  surface-variant: '#e1e3e3'
typography:
  display-data:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.02em
  display-data-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
  headline-md:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-sm:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-muted:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  base: 8px
  card-padding: 24px
  gutter: 24px
  margin-mobile: 16px
  margin-desktop: 40px
---

## Brand & Style
The design system is engineered for the Indian retail investor, prioritizing clarity, trust, and a sense of institutional calm. The aesthetic is **Corporate / Modern** with a focus on high-legibility data visualization and generous whitespace to reduce cognitive load during financial decision-making. 

The visual narrative centers on a "vault-like" stability, utilizing a deep teal foundation anchored by a precise crimson accent. The interface avoids the "dashboard fatigue" common in fintech by adopting a lower information density, allowing critical portfolio metrics to breathe. The emotional response should be one of control and professional-grade reliability.

## Colors
The palette is dominated by the **Deep Teal** (#15616B) sidebar, which serves as the structural anchor of the application. 

- **Primary & Secondary:** Deep Teal is used for navigation and primary actions. A **Thin Crimson** (#B02A30) is used strictly as a vertical accent on the active state or sidebar edge to provide a high-end, bespoke feel.
- **Canvas:** The background uses a soft **Light Blue-Grey** (#F2F6F9) to provide subtle contrast against white data cards.
- **Semantics:** Indicators follow a specific logic: **Teal-Green** for gains, **Crimson** for losses, and **Amber** for stale data or warnings. All semantic pairings must maintain WCAG 2.1 AA compliance against white and light-grey backgrounds.

## Typography
This design system utilizes **Inter** for its humanist qualities and exceptional clarity in data-heavy environments. 

- **Numerical Data:** Large values use `display-data` with a semi-bold weight. Indian Rupee (₹) symbols should be scaled slightly smaller (approx 80%) than the integer to keep focus on the magnitude.
- **Indian Digit Grouping:** Numbers must follow the `##,##,###.##` format (e.g., ₹10,00,000).
- **Labels:** Muted labels (`label-muted`) are placed directly below primary data points in `#8FA0B0`, providing context without competing for attention.
- **Accessibility:** Minimum body text size is 14px to ensure readability for a broad demographic.

## Layout & Spacing
The layout follows a **8px spacing grid** with a philosophy of intentional "under-density." 

- **Grid:** A 12-column fluid grid is used for desktop, transitioning to a single column for mobile. 
- **White Space:** Use generous vertical margins (40px+) between major sections to prevent the UI from feeling cluttered. 
- **Sidebar:** A fixed-width sidebar rail (280px) sits on the left, featuring the Deep Teal background and the 4px Crimson accent on the far-left edge.
- **Mobile Adaption:** On mobile devices, the sidebar collapses into a bottom navigation bar or a hamburger menu, and internal card padding reduces from 24px to 16px.

## Elevation & Depth
Depth is created through **Tonal Layering** rather than heavy shadows.

- **Cards:** White surfaces sit atop the `#F2F6F9` canvas. 
- **Borders:** Every card features a **1px hairline border** in `#E4EBF1`. 
- **Shadows:** Use a singular, very soft shadow for cards: `0px 4px 12px rgba(21, 97, 107, 0.04)`. The slight teal tint in the shadow connects the element to the primary brand color.
- **Interactive Elements:** Buttons and input fields use a subtle 1px inset shadow or a slightly darker border on hover to indicate tactility.

## Shapes
The shape language is sophisticated and modern. 

- **Cards & Modals:** Use a consistent **10px corner radius** (defined as `rounded-lg` in this system).
- **Buttons & Inputs:** Use the standard 8px (`0.5rem`) radius to maintain a professional look.
- **Status Pills:** Small indicators for "Gains" or "Losses" use a fully rounded/pill-shaped geometry (24px+) to distinguish them from structural elements.

## Components
- **Buttons:** Primary buttons use the Deep Teal background with white text. Secondary buttons use a transparent background with the `#E4EBF1` border.
- **Portfolio Cards:** These must contain a `label-muted` title, a `display-data` value, and a `semantic` trend indicator (e.g., +2.4% with an up arrow).
- **Trend Indicators:** Icons (up/down arrows) should be 12px in size, placed immediately to the left of the percentage value.
- **Input Fields:** Backgrounds should be white with the standard hairline border. Focus states use a 2px Deep Teal outer glow.
- **Sidebar Items:** The active state is indicated by a subtle background shift (10% lighter than primary) and the 4px Crimson left-edge border.
- **Data Tables:** Use "No-Border" rows with subtle `#F2F6F9` dividers. Row height should be a minimum of 56px to maintain the low-density feel.