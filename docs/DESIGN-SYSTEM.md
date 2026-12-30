# Nawasena Stay UI Foundation

This guide describes the canonical UI foundation introduced in v4.0.5. It is presentation-only; booking, payment, authorization, API, database, and research behavior remain in their original owning modules.

## Layers

- `app/styles/tokens.css` owns primitive palette, semantic color/elevation/space/type/radius/motion tokens, and light/dark semantic values. Repeated fixed spacing, type sizes, and radii should use a token when they match the shared scale.
- `app/globals.css` owns feature layouts and responsive behavior. It references semantic `--color-*`, `--elevation-*`, `--space-*`, `--layout-*`, `--motion-*`, and `--type-*` tokens rather than literal UI colors.
- `app/components/ui-primitives.tsx` provides canonical reusable `Button`, `StatusBadge`, and `Surface` components.
- `app/components/ui-state-provider.tsx` owns transient global UI state (confirmation and notice queue), and uses the shared `Button` primitive.

## Theme switching contract

The light theme is the current active design. Theme-ready dark semantic values are already defined. To activate dark tokens for a future theme switcher, set `document.documentElement.dataset.theme = "dark"`; return to light with `document.documentElement.dataset.theme = "light"`. There is deliberately no user-facing toggle in this revision.

Do not use palette tokens directly in feature selectors. Use semantic roles such as `--color-surface`, `--color-text-primary`, `--color-border-default`, `--color-brand-primary`, and `--color-status-warning-bg`. Artwork tokens (`--art-*`) are the exception: they preserve the brand illustration independently from interface theme colors.

## Component conventions

- Use `<Button variant="primary|outline|quiet|danger">` for new action buttons. Always set `type="submit"` explicitly for form submission; default is `button`.
- Use `<StatusBadge tone="success|warning|danger|info|neutral">` for new status labels.
- Use `<Surface tone="default|muted|raised">` for reusable panel wrappers. The existing `admin-panel-card` class may be composed with `Surface` to keep its established layout while inheriting semantic surface colors.
- Keep page-specific class names for layout/geometry only; colors, border colors, radii, typography roles, and effects should come from tokens.
- Do not add raw hex/RGB colors in `app/globals.css`, use inline styles for brand colors, or duplicate the shared button's base behavior.
- Keep business state page-local. The global UI provider is only for transient interface state and must not become a booking/payment data store.

## Validation

Run `npm run design:tokens:audit` after design-system changes. It checks that feature styles do not contain hard-coded color literals, referenced tokens are defined (apart from Next.js font variables), and both theme palettes exist.
