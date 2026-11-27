
# CSV Import Validator

[**Live Demo**](https://csv-import-validator.netlify.app/)

A web app for validating CSV files before customer records go through matching and enrichment.

The example workflow involves a nonprofit looking to enrich its donor records with additional information, such as estimated net worth or homeownership. To do that, the nonprofit needs to provide identifying information about its donors. Missing or incorrectly formatted data can prevent records from being matched.

The validator helps identify those issues before submission.

## What it does

- Upload a CSV or try the built-in example.
- Map columns to supported identifiers, including email, mailing address, ZIP code, phone number, and name.
- Validate individual records and identify which are eligible for matching.
- Download an Excel report with affected records and suggested corrections.
- Simulate submitting eligible records without rejecting the entire file.

## How I built it

I defined the requirements, validation rules, and workflow, then used Codex to implement and test the app. I also created QA test files and made changes based on feedback from two usability sessions.

The app runs locally in the browser. Submission is simulated; no actual matching or enrichment takes place.

## Potential improvements

A few areas I'd like to explore in future iterations:

- **Multiple identifiers per record:** Support personal and work emails, multiple phone numbers, and different mailing addresses.
- **Reusable validation:** Separate the validation rules from the CSV upload interface so other data ingestion workflows could use them.
- **Import history and corrections:** Track submitted files and allow users to correct excluded records without starting over.
- **Suggested column mappings:** Identify likely matches between CSV columns and supported identifiers, while letting users confirm the selections.
