# Эталоны русской речи

[English](README.md) · **Русский**

Три неизменённых WAV из Google FLEURS, ru_ru, test, ревизия
[70bb2e84](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/ru_ru).
Источник — audio/test.tar.gz, оригинальные имена и длины сверены с test.tsv.
Авторство — Google, Conneau et al., FLEURS (2022), https://arxiv.org/abs/2205.12446.
Лицензия записей — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Список файлов, SHA-256 и проверяемые опорные слова приведены в index.json.
Формат — IEEE float32 mono 16 кГц. В стенде в память копируются только отсчёты
из секции data. Паузы и шум создаются при тестировании. В релиз Worker эти файлы не входят.
