# Leivern

Leivern helps supplier onboarding teams look up a Legal Entity Identifier and evaluate signed GLEIF evidence from Primus. The live registry lookup is unsigned. Import an original Primus attestation or Leivern passport to check six authenticated historical fields and apply an onboarding policy.

## Preview and release

```sh
node build.mjs
node preview.mjs
```

Open [the local preview](http://127.0.0.1:4173). The example performs a real GLEIF query. To verify evidence, import a compatible Primus JSON response from your own device. No wallet, extension, sign-in, or backend is needed for lookup and verification. The verifier does not upload the JSON.

Publish only `dist/` to a static host such as Cloudflare Workers Static Assets. There are no environment variables or server routes. The browser accesses GLEIF directly. `dist/SHA256SUMS.txt` lists the public asset digests. No live service was deployed.

## What verification means

The verifier re-encodes the attestation using the Enterprise SDK format and recovers the pinned Primus production signer with ethers 6.17.0. It requires the exact HTTPS GLEIF record URL and GET method, a valid and matching LEI, six fixed extraction paths, a signed timestamp, and valid claims. It uses the signed historical data for screening. The registry lookup provides a separate current view.

The EEA and Germany policies require an active entity, issued registration, an in-scope jurisdiction, and evidence no older than 30 days. An old proof can retain a valid signature and still require review. Neither policy assesses ownership, solvency, or fraud risk. The export preserves the original signed strings in a versioned JSON wrapper. Share it only with intended recipients since the envelope can contain recipient and proof metadata.

## Test the release

```sh
LEIVERN_TEST_PROOF=/absolute/path/to/private-proof.json node --test tests/core.test.mjs
LEIVERN_TEST_PROOF=/absolute/path/to/private-proof.json node tests/browser.test.mjs
```

The browser check requires Chrome and an internet connection to GLEIF. Set `LEIVERN_CHROME` if Chrome is in a different location. The private proof is deliberately absent from the distribution and repository. The browser check uses a fresh profile and saves screenshots in the gitignored `.leivern-private/stage-05-screenshots/` folder. Supply evidence you are authorized to display in screenshots.

The protected Backend pilot remains separate and disabled. Production Core envelope acceptance, account free entitlement and paid fallback, and provider-side expiry and replay still need confirmation before owner-controlled issuance.
