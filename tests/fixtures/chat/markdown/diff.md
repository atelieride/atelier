What changed:

```diff
@@ -10,4 +10,4 @@
 const sum = add(lines);
-return addVat(sum);
+return addVat(applyTiers(sum));
```
