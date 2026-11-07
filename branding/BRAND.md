# ECI Brand Guide for Digital Products

> **Purpose:** This file is the implementation-ready brand standard for ECI websites, portals, dashboards, internal tools, and customer-facing applications. It is written for designers, engineers, and AI coding assistants such as GitHub Copilot.
>
> **Source of truth:** ECI Brand Guidelines 2025. If this file conflicts with approved ECI artwork or guidance issued by ECI Marketing, the approved artwork and latest Marketing guidance take precedence.

## 1. Brand foundation

### Brand name

**ECI**

### Tagline

**Anchored in Mission**

### Brand character

ECI experiences should feel:

- Expert
- Clear
- Trustworthy
- Secure
- Modern
- Sophisticated
- Calm
- Purposeful
- Human
- Operationally precise

The visual system should communicate confidence without feeling loud, trendy, playful, or ornamental. Interfaces should favor strong hierarchy, generous whitespace, disciplined color usage, and direct language.

### Core principles

1. **Clarity first.** Make the next action, current state, and important information immediately understandable.
2. **Trust through consistency.** Use approved tokens, repeated patterns, predictable interactions, and unambiguous status messaging.
3. **Purposeful restraint.** Use color, imagery, and motion only when they improve meaning or navigation.
4. **Human expertise.** Present complex technology and operational information in approachable language.
5. **Secure by design.** Avoid visual or interaction patterns that weaken confidence, obscure consequences, or encourage accidental disclosure.

---

## 2. Logo system

### Official artwork only

Always use official logo files supplied by ECI Marketing. Do not recreate the ECI wordmark, symbol, proportions, spacing, or geometry in HTML, CSS, SVG, a drawing tool, or generative AI.

### Logo composition

The primary ECI logo contains:

- The ECI wordmark
- The ECI square-based brand symbol

The full primary logo is the default choice for application headers, sign-in screens, landing pages, documentation, and other branded surfaces.

### Symbol usage

The standalone brand symbol may be used when the ECI identity is already clear, including:

- Browser favicons
- Pinned app icons
- Compact navigation
- Mobile app icons
- Social avatars
- Small loading or launch surfaces

Do not use the standalone symbol as a replacement for the full logo when users may not already know the product is from ECI.

### Clear space

Maintain clear space around the logo equal to at least **one-half of the wordmark letterform height**. No text, icons, borders, photographs, or other graphic elements may enter this area.

Use more space when possible. The minimum clear-space rule is not a target for crowded layouts.

### Approved color treatments

Use only approved logo artwork for these treatments:

- ECI color logo on white
- White ECI logo on ECI Blue
- Monochrome dark logo on white
- Monochrome white logo on a sufficiently dark background

### Logo prohibitions

Never:

- Recreate the logo
- Use the wordmark without the brand symbol
- Stretch, compress, skew, crop, or warp the logo
- Rotate or angle the logo
- Add a drop shadow, glow, outline, bevel, gradient, texture, or animation
- Change individual logo colors
- Place the logo on a visually noisy or low-contrast background
- Put the logo inside an unapproved badge or shape
- Use the logo as a decorative pattern
- Animate the logo parts independently

### Repository asset convention

Store approved artwork separately from application source code:

```text
/public/brand/
  eci-logo-color.svg
  eci-logo-white.svg
  eci-logo-mono.svg
  eci-symbol-color.svg
  eci-symbol-white.svg
  favicon.svg
```

Asset names above are recommended conventions, not substitutes for approved files. Do not generate missing artwork.

---

## 3. Color system

### Core palette

| Token | Name | HEX | RGB | Intended use |
|---|---|---:|---:|---|
| `--eci-blue` | ECI Blue | `#2B2867` | `43, 40, 103` | Primary brand color, navigation, high-emphasis surfaces, headings |
| `--eci-white` | White | `#FFFFFF` | `255, 255, 255` | Main background, whitespace, reversed text |
| `--eci-mauve` | Mauve | `#858CB4` | `133, 140, 180` | Secondary emphasis and highlighted messaging |
| `--eci-lime` | Lime | `#96C038` | `150, 192, 56` | Sparing high-value accent |
| `--eci-teal` | Teal | `#00929E` | `0, 146, 158` | Alternate accent, supporting data and information |

### Color roles

#### ECI Blue

ECI Blue is the foundation of the identity. Use it for:

- Primary navigation
- Hero areas
- Key headings
- Branded application chrome
- Primary buttons when contrast requirements are met
- Selected states
- High-confidence, high-importance visual anchors

Do not allow the entire experience to become a solid field of blue. Pair it with generous white surfaces.

#### White

White is an active brand element, not merely an empty background. Use it to create space, legibility, and a considered experience.

#### Mauve

Use Mauve to highlight a key phrase, an entire line, or secondary supporting information. Prefer highlighting the primary message rather than isolated decorative words.

#### Lime

Lime is the most visually prominent accent and should be used sparingly. Suitable uses include:

- A small active-state marker
- A controlled data-series accent
- A short underline or rule
- A small success-adjacent highlight where semantics remain clear

Do not use Lime for large page backgrounds or long passages of text. Do not rely on Lime alone to communicate success.

#### Teal

Teal is the alternate accent. Suitable uses include:

- Informational highlights
- Secondary chart series
- Focused graphic details
- Supporting navigation or content accents

### Tints

Approved brand tint levels are:

- 70%
- 50%
- 25%
- 5%

Tints are useful for charts, tables, infographics, subtle backgrounds, and borders. Generate them consistently rather than choosing arbitrary opacity values.

### CSS tokens

```css
:root {
  --eci-blue: #2b2867;
  --eci-white: #ffffff;
  --eci-mauve: #858cb4;
  --eci-lime: #96c038;
  --eci-teal: #00929e;

  --eci-blue-70: color-mix(in srgb, var(--eci-blue) 70%, white);
  --eci-blue-50: color-mix(in srgb, var(--eci-blue) 50%, white);
  --eci-blue-25: color-mix(in srgb, var(--eci-blue) 25%, white);
  --eci-blue-05: color-mix(in srgb, var(--eci-blue) 5%, white);

  --eci-mauve-70: color-mix(in srgb, var(--eci-mauve) 70%, white);
  --eci-mauve-50: color-mix(in srgb, var(--eci-mauve) 50%, white);
  --eci-mauve-25: color-mix(in srgb, var(--eci-mauve) 25%, white);
  --eci-mauve-05: color-mix(in srgb, var(--eci-mauve) 5%, white);

  --eci-lime-70: color-mix(in srgb, var(--eci-lime) 70%, white);
  --eci-lime-50: color-mix(in srgb, var(--eci-lime) 50%, white);
  --eci-lime-25: color-mix(in srgb, var(--eci-lime) 25%, white);
  --eci-lime-05: color-mix(in srgb, var(--eci-lime) 5%, white);

  --eci-teal-70: color-mix(in srgb, var(--eci-teal) 70%, white);
  --eci-teal-50: color-mix(in srgb, var(--eci-teal) 50%, white);
  --eci-teal-25: color-mix(in srgb, var(--eci-teal) 25%, white);
  --eci-teal-05: color-mix(in srgb, var(--eci-teal) 5%, white);
}
```

Provide literal fallback values if the supported browser set does not include `color-mix()`.

### Functional UI colors

The official brand palette is not a complete semantic status palette. For production applications, define accessible colors for:

- Success
- Warning
- Error
- Information
- Disabled states
- Neutral borders and surfaces

Keep semantic colors visually compatible with the brand, but do not repurpose ECI Lime, Teal, or Mauve when doing so would make a status ambiguous. Functional clarity takes priority. Every functional color must pass the contrast rules in this document and must be paired with text or an icon.

### Contrast

Meet or exceed WCAG 2.2 AA:

- Normal text: at least **4.5:1**
- Large text: at least **3:1**
- UI controls, focus indicators, and meaningful graphics: at least **3:1** against adjacent colors

Never communicate meaning by color alone.

---

## 4. Typography

### Typefaces

| Role | Typeface | Weight |
|---|---|---:|
| Headings | Darker Grotesque | Medium 500 |
| Subheadings | Darker Grotesque | Medium 500 |
| Callouts and CTAs | Darker Grotesque | Medium 500 |
| Body and UI copy | Poppins | Regular 400 |
| Strong body emphasis | Poppins | SemiBold 600 |
| Body italics | Poppins | Italic 400 |
| System fallback | Arial | Regular/Bold/Italic |

Darker Grotesque and Poppins are open-source fonts available through Google Fonts. For products with privacy, performance, or offline requirements, self-host approved font files rather than loading fonts from a third-party CDN.

### Font stack

```css
:root {
  --font-display: "Darker Grotesque", Arial, sans-serif;
  --font-body: "Poppins", Arial, sans-serif;
}
```

### Recommended digital type scale

The official guidelines define font families and usage, but not an exhaustive application scale. The following scale is an implementation recommendation:

```css
:root {
  --text-xs: 0.75rem;    /* 12px */
  --text-sm: 0.875rem;   /* 14px */
  --text-base: 1rem;     /* 16px */
  --text-lg: 1.125rem;   /* 18px */
  --text-xl: 1.25rem;    /* 20px */
  --text-2xl: 1.5rem;    /* 24px */
  --text-3xl: 2rem;      /* 32px */
  --text-4xl: 2.5rem;    /* 40px */
  --text-5xl: 3.5rem;    /* 56px */
}
```

### Recommended hierarchy

| Element | Family | Size | Weight | Line height |
|---|---|---:|---:|---:|
| Display | Darker Grotesque | 56px | 500 | 1.0 |
| H1 | Darker Grotesque | 40px | 500 | 1.05 |
| H2 | Darker Grotesque | 32px | 500 | 1.1 |
| H3 | Darker Grotesque | 24px | 500 | 1.15 |
| H4 | Darker Grotesque | 20px | 500 | 1.2 |
| Body large | Poppins | 18px | 400 | 1.55 |
| Body | Poppins | 16px | 400 | 1.5 |
| Body small | Poppins | 14px | 400 | 1.45 |
| Label/caption | Poppins | 12–14px | 600 | 1.35 |

Use fluid scaling for display typography where appropriate, but preserve readable minimums.

### Typography rules

- Use sentence case for headings and controls.
- Left-align body copy by default.
- Keep body lines near 45–75 characters where practical.
- The brand guideline recommends approximately 9–10 words per line in composed marketing layouts. Product interfaces may use longer lines when necessary, but should preserve readable measure.
- Center short headings only when the composition benefits from it.
- Center short text in small callout or metric cards only when it improves comprehension.
- Avoid right-aligned prose.
- Never justify text.
- Use Poppins SemiBold for emphasis rather than using multiple colors or arbitrary sizes.
- Use Mauve selectively to emphasize a complete phrase or primary message in a large heading.

### Typography prohibitions

Do not:

- Use all caps for headings
- Mix multiple font families beyond the approved stack
- Apply extreme letter spacing or line spacing
- Mix arbitrary sizes within one heading
- Use decorative display fonts
- Use color as the only means of emphasis
- Create long centered paragraphs

---

## 5. Layout and spacing

### Grid

Use a responsive grid with clear alignment and generous margins.

Recommended defaults:

- Desktop content maximum: `1200px` to `1440px`
- Reading content maximum: `720px` to `800px`
- Desktop gutters: `32px` to `64px`
- Tablet gutters: `24px` to `32px`
- Mobile gutters: `16px` to `24px`

### Spacing scale

Use an 8px-centered spacing system:

```css
:root {
  --space-1: 0.25rem; /* 4px */
  --space-2: 0.5rem;  /* 8px */
  --space-3: 0.75rem; /* 12px */
  --space-4: 1rem;    /* 16px */
  --space-5: 1.5rem;  /* 24px */
  --space-6: 2rem;    /* 32px */
  --space-7: 3rem;    /* 48px */
  --space-8: 4rem;    /* 64px */
  --space-9: 6rem;    /* 96px */
}
```

### Shape

Use shapes with restraint. Recommended application defaults:

- Buttons and inputs: 6–8px radius
- Cards and dialogs: 8–12px radius
- Pills: only for tags, statuses, or compact filters
- Shadows: subtle and reserved for true elevation

Avoid excessively rounded, bubbly, glassmorphic, or heavily shadowed components. Square-derived details may echo the ECI symbol, but they must not imitate or reconstruct the official logo.

### Borders and depth

Prefer:

1. Whitespace
2. Subtle tint changes
3. Thin borders
4. Minimal shadows

Do not place every section in a card. Use cards only for content that is genuinely grouped, selectable, or independently actionable.

---

## 6. Imagery and graphic language

### People photography

Choose photographs that are:

- Candid
- Naturally lit
- Set in realistic environments
- Inclusive across ages, ethnicities, genders, and roles
- Focused on genuine work, collaboration, or expertise

Avoid:

- Staged poses
- Subjects looking directly into the camera without a clear editorial reason
- Artificially perfect or generic corporate scenes
- Overprocessed lighting
- Visual clichés that misrepresent technology or security

### Anchors, chains, and water

The brand's “Anchored in Mission” narrative supports abstract, closely cropped imagery of:

- Anchors
- Chains
- Water

Use these motifs as atmospheric or editorial assets, not as literal icons for product functions. A chain image should not represent “link,” and an anchor image should not replace navigation semantics.

### Square motif

Squares derived from the ECI symbol may be used as:

- Image framing details
- Cropping devices
- Corner accents
- Section transitions
- Focus markers
- Subtle background patterns

Do not assemble squares in a way that appears to be a modified logo. Keep the motif secondary to the content.

### Image treatment

Recommended treatments include:

- Strong crops
- Blue or Mauve

> **Note:** the copy of this guide in the repository ends here; the rest of section 6 onward was not supplied. Ask ECI Marketing for the full ECI Brand Guidelines 2025.
