# Ember Mechanical's synthetic Jobber snapshot

These are authored records for a US trade business with six active technicians
and one inactive technician. Work report headers are selected columns from
Jobber's documented CSV exports, with filenames normalized for Glove. No rows
were obtained from a Jobber account. The roster is a separately saved GraphQL
User response because the report files have assignment names only.

- [Export Clients](https://help.getjobber.com/en/articles/export-client-information/) and [J_ID and custom field conventions](https://help.getjobber.com/en/articles/how-to-make-mass-updates-to-clients/)
- [One-off jobs](https://help.getjobber.com/en/articles/one-off-jobs-report/), [recurring jobs](https://help.getjobber.com/en/articles/recurring-jobs-report/), [visits](https://help.getjobber.com/en/articles/visits-report/)
- [Quotes](https://help.getjobber.com/en/articles/quotes-report/), [invoices](https://help.getjobber.com/en/articles/invoices-report/), [requests](https://help.getjobber.com/en/articles/requests-report/)
- [Products and services](https://help.getjobber.com/en/articles/products-services-list/), [Jobber User object](https://developer.getjobber.com/docs/)

The CSVs cover split client exports, a continuation row with a different
property ID, a repeated row, people with the same name, accented text, a
multiline custom field with a private attachment link, archive and paid states,
a missing client, and a visit date on the fall clock change in America/Chicago.
An identical visits-report row can be a distinct source visit because Jobber
does not identify visits on this report. The fixture tests that both survive.
The provider cannot export permanently deleted clients or users. The fixture
represents a missing client through an unmatched historical work report.
