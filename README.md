# Ekka Windows

Customisations for the Ekka Windows CRM on ERPNext.

- **Theme**: the desk uses the colours the team is used to (dark navy menu, blue primary buttons).
- **Opportunity Board**: a board of opportunities by pipeline stage, in pipeline order and stage colours. Drag a card to another column to change its stage.
- **Stage rules**: when an opportunity's stage changes, its probability and open / won / lost status are set from the pipeline definition, however the record is changed.

The pipeline (stage order, probability, category and colour) is defined once in `ekka_windows/ekka_windows_core/pipeline.py`.

## Install

```
bench get-app https://github.com/Admin-sevenlabs/ekka_windows
bench --site <site> install-app ekka_windows
```

## License

MIT
