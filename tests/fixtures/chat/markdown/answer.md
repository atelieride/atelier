## How the discounts work

The total goes through **three steps**, *always* in this order, and lives in `src/cart/total.ts:12`. The old field ~~discount~~ isn't needed any more[^1].

1. sum of the lines
2. discount by tiers
   - under 100 € none
   - the rest is up to `applyTiers`
3. tax, with [the rounding up](https://example.com/rounding)

| From | Off | Example |
| :-- | :-: | --: |
| 0 € | none | 80.00 € |
| 100 € | **5%** | 114.00 € |
| 250 € | **10%** | 270.00 € |

```ts
export function applyTiers(sum: Money): Money {
  const tier = TIERS.find((t) => sum >= t.from); // from the top
  return tier ? sum * (1 - tier.off) : sum;
}
```

> [!WARNING]
> The discount comes **before** the tax: another order is another price.

- [x] function and tests
- [ ] label in the cart

<details>
<summary>Why not in the database</summary>
The tiers change twice a year: a constant is read and tried better.
</details>

To try it: <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>B</kbd>, then

```diff
-return addVat(lines);
+return addVat(applyTiers(lines));
```

---

A component like <Price /> written in the text stays in sight, and $5 stays $5.

[^1]: It can still be read in old orders.
