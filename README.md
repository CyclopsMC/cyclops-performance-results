# Cyclops Performance Results

This repository contains continuous performance measurements for different benchmarks within Cyclops projects.

Results are stored per project and per branch, under `CyclopsMC/<project>/<branch>/benchmarks`.
All of them can be browsed on the **[dashboard](https://cyclopsmc.github.io/cyclops-performance-results/)**.

* Integrated Dynamics:
    * [26-lts](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/master-26-lts/benchmarks/)
    * [26](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/master-26/benchmarks/)
    * [1.21-lts](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/master-1.21-lts/benchmarks/)
    * [1.21](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/master-1.21/benchmarks/)
    * Feature branches:
        * [fuzzing](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/feature/fuzzing/benchmarks/)
        * [performance-tracking](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedDynamics/feature/performance-tracking/benchmarks/)
* Integrated Tunnels:
    * [1.21-lts](https://cyclopsmc.github.io/cyclops-performance-results/CyclopsMC/IntegratedTunnels/master-1.21-lts/benchmarks/)

## How the site is built

The benchmark workflows of the projects above push their results here with [github-action-benchmark](https://github.com/benchmark-action/github-action-benchmark), as `CyclopsMC/<project>/<branch>/benchmarks/data.js`.
On every push to `master`, [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs `tools/build-site.js`, which gives every results directory the dashboard page (from `dashboard/assets/`) as its `index.html`, and deploys the result to GitHub Pages.
The page that github-action-benchmark writes stays available as `classic.html`, and nothing is committed back to this repository.

To preview the site locally:

```bash
node tools/build-site.js _site
python3 -m http.server -d _site
```

The fonts in `dashboard/assets/fonts/` are Lora and Open Sans, under the SIL Open Font License (see the `OFL` files next to them).
