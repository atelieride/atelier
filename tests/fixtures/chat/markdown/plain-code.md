A tree of folders:

```
src/
├── cart/
│   ├── total.ts
│   └── tiers.ts
└── labels.json
```

Some JSON:

```
{ "from": 100, "off": 0.05, "label": "5%", "last": null }
```

What a command said:

```
$ npm test
 ✓ src/cart/total.test.ts (4 tests)
 Tests  4 passed (4)
```

A change:

```
@@ -1,3 +1,3 @@
 const sum = add(lines);
-return addVat(sum);
+return addVat(applyTiers(sum));
```

Plain words:

```
From 100 € the cart is 5% off.
```
