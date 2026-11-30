# Аудит SOLID и структуры site

Базовая ревизия `d9d9c6a93f38924aeedc9bc2ba157658e6f40338`. В охвате 27 файлов, из них 22 JS-модуля, две HTML-страницы, две иконки PNG и один шрифт TTF. Реестр содержит 5 435 объявлений и 5 832 обращения к свойствам. Пропусков при сверке не обнаружено. [Метод и результат сверки](inventory/README.md#сверка)

## Навигация по файлам

В отчёте по каждому файлу есть разбор обязанностей, применимости принципов SOLID и порядка чтения. Ссылки на шаги ведут к приоритетам, зависимостям и локальным проверкам. Решение по каждому файлу приведено в [пофайловой таблице плана](refactoring-plan.md#решения-по-исходным-файлам).

| Файл | Раздел аудита | Решение или шаг |
| --- | --- | --- |
| `site/error.html` | [Страница ошибки и встроенный CSS](entrypoints.md#siteerrorhtml) | [R1](refactoring-plan.md#порядок-рефакторинга) |
| `site/favicon-16.png` | [Иконка 16 × 16 и подключения](entrypoints.md#sitefavicon-16png) | [Сохранить ресурс и оба подключения](refactoring-plan.md#решения-по-исходным-файлам) |
| `site/favicon-32.png` | [Иконка 32 × 32 и подключения](entrypoints.md#sitefavicon-32png) | [Сохранить ресурс и оба подключения](refactoring-plan.md#решения-по-исходным-файлам) |
| `site/fonts/win55/Win55-Regular-12.ttf` | [Шрифт Win-55 и подключение](rendering.md#sitefontswin55win55-regular-12ttf) | [Сохранить ресурс и URL](refactoring-plan.md#решения-по-исходным-файлам) |
| `site/index.html` | [Основная страница и встроенный CSS](entrypoints.md#siteindexhtml) | [R1](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/app.js` | [Встроенные приложения](viewers.md#sitejsappjs) | [R5, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/catalog.js` | [Листинги, кеш и состояние папки](catalog.md#catalogjs) | [R3, R4](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/config.js` | [Общие настройки сайта](catalog.md#configjs) | [Сохранить общие настройки](refactoring-plan.md#решения-по-исходным-файлам) |
| `site/js/download.js` | [Загрузки и их реестр](catalog.md#downloadjs) | [R8](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/font.js` | [Выбор шрифта и измерение текста](rendering.md#sitejsfontjs) | [R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/font_data.js` | [Таблицы растровых глифов](rendering.md#sitejsfont_datajs) | [Сохранить таблицы в отдельном файле](refactoring-plan.md#решения-по-исходным-файлам) |
| `site/js/image.js` | [Состояние и отображение изображений](viewers.md#sitejsimagejs) | [R4, R5, R7, R8](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/layout.js` | [Раскладка и геометрия](interface-modes.md#sitejslayoutjs) | [R2, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/main.js` | [Запуск, кадр, ввод и DOM-контролы](entrypoints.md#sitejsmainjs) | [R1, R2, R3, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/markdown.js` | [Разбор Markdown и раскладка обучения](notes.md#sitejsmarkdownjs) | [R6](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/media.js` | [Воспроизведение и транспорт](viewers.md#sitejsmediajs) | [R2, R5, R7, R8](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/metrics.js` | [Общие размеры интерфейса](rendering.md#sitejsmetricsjs) | [R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/note.js` | [Состояние, отображение и ссылки заметки](notes.md#sitejsnotejs) | [R4, R5, R6, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/paint.js` | [Отрисовка и растеризация](rendering.md#sitejspaintjs) | [Вернуться к границе кеша при изменении масок Win-55](refactoring-plan.md#условия-для-отложенных-изменений) |
| `site/js/pmc.js` | [Каталог Desktop и предпросмотр](catalog.md#pmcjs) | [R2, R4, R5, R6, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/pocket.js` | [Раскладка, вкладки и переходы Pocket](interface-modes.md#sitejspocketjs) | [R2, R3, R4, R5, R6, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/tags.js` | [Метаданные ID3 и Vorbis](viewers.md#sitejstagsjs) | [R8](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/texts.js` | [Словари интерфейса и обучения](notes.md#sitejstextsjs) | [R4](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/theme.js` | [Профили тем и цветовые роли](rendering.md#sitejsthemejs) | [R4](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/view.js` | [Координаты поверхности, оверлеи и адрес](entrypoints.md#sitejsviewjs) | [R2, R3](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/widgets.js` | [Виджеты и области взаимодействия](rendering.md#sitejswidgetsjs) | [R2, R7](refactoring-plan.md#порядок-рефакторинга) |
| `site/js/workspace.js` | [Плитки, фокус и переходы Desktop](interface-modes.md#sitejsworkspacejs) | [R2, R3, R5, R6, R7](refactoring-plan.md#порядок-рефакторинга) |

## Как найти объявление

1. Возьмите `path` из [перечня файлов](inventory/files.json). В [реестре объявлений](inventory/declarations.json) найдите это значение и `name`. Поле `scope` различает одноимённые записи, а `line` и `column` указывают место в базовой ревизии, начиная с единицы.
2. Посмотрите `initializer`, `selector` и `default` для источника значения и `uses` для связанных статических чтений и записей. Для чтений через другой объект найдите сочетание `name` и `receiver` в [реестре обращений к свойствам](inventory/member-accesses.json) и проверьте тип получателя в исходнике. [Значения полей и правила привязки](inventory/README.md#как-читать-записи)
3. По `path` откройте раздел отчёта в таблице выше. Найдите диапазон строк, содержащий объявление, затем откройте решение или шаг и его локальные проверки.

Например, `frameRect` объявлено присваиванием в `site/js/media.js:473:10` в области `module > Player@250:8 > drawVideo@469:12 > block@469:25`. Его начальное значение `frame` задаёт прямоугольник видео. Реестр обращений показывает чтение через `body.frameRect` в `Workspace.doubleClick`. В исходнике оно следует за проверкой `body instanceof Player` и используется для переключения Full. Этот путь разбирается в аудите просмотрщика и режима Desktop. План связывает геометрию кадра с R2 и управление Full с R5. [Запись об отрисовке видео](viewers.md#sitejsmediajs), [потребитель в Desktop](interface-modes.md#sitejsworkspacejs), [шаги R2 и R5](refactoring-plan.md#порядок-рефакторинга)

## Подтверждение критериев и Definition of Done

| Пункт | Материал для сверки |
| --- | --- |
| AC1 | Полный перечень файлов, разделы обеих HTML-страниц со встроенным CSS и подключения PNG и TTF. [Перечень](inventory/files.json), [страницы и иконки](entrypoints.md), [ресурс Win-55](rendering.md#sitefontswin55win55-regular-12ttf) |
| AC2 | Сверка объявлений по AST, включая вложенные и анонимные функции, деструктуризацию, приватные поля и поля от присваиваний. Перечни сгруппированных данных даны в соответствующих разделах отчёта. [Реестр](inventory/declarations.json), [метод и итог сверки](inventory/README.md#сверка), [например, таблицы глифов](rendering.md#sitejsfont_datajs) |
| AC3 | Применимость пяти принципов по файлам, замечания с местами в коде, сценариями сопровождения, фактическими потребителями и обоснованием. [Запуск и ввод](entrypoints.md), [режимы](interface-modes.md), [каталог](catalog.md), [просмотрщики](viewers.md), [заметки](notes.md), [отрисовка](rendering.md) |
| AC4 | Области видимости, источники и использования значений в реестрах, потоки управления и побочные эффекты функций в отчётах по файлам, выводы о группировке и порядке чтения. [Объявления](inventory/declarations.json), [обращения к свойствам](inventory/member-accesses.json), [навигация по отчётам](#навигация-по-файлам) |
| AC5 | Решения по всем исходным файлам с выводами аудита и сценариями сопровождения, назначение, публичный контракт и зависимости целевых модулей. [Решения](refactoring-plan.md#решения-по-исходным-файлам), [целевые модули](refactoring-plan.md#целевые-модули) |
| AC6 | Шаги R1–R8 с приоритетом, зависимостями, перечнем файлов, результатом, локальными проверками и ссылками на выводы. [Порядок рефакторинга](refactoring-plan.md#порядок-рефакторинга) |
| AC7 | Условия, действия, ожидаемый результат и место проверки сценариев G01–G13 для обоих режимов, обеих тем и поддерживаемых способов взаимодействия. [Матрица регрессий](refactoring-plan.md#матрица-регрессий) |
| DoD1 | Зафиксирована ревизия, опубликованы воспроизводимая сверка и её результат. В навигации доступны HTML/CSS и подключения бинарных ресурсов. [Реестр и команды](inventory/README.md), [навигация по файлам](#навигация-по-файлам) |
| DoD2 | По строке файла доступна оценка SOLID и порядка чтения, по координатам объявления можно найти разбор его роли и зависимостей. [Навигация по файлам](#навигация-по-файлам), [пример записи в отчёте](viewers.md#sitejsmediajs) |
| DoD3 | По каждому файлу связан вывод с решением и, где применимо, шагом. Контракты и проверки описаны в плане. [Решения](refactoring-plan.md#решения-по-исходным-файлам), [целевые модули](refactoring-plan.md#целевые-модули), [порядок рефакторинга](refactoring-plan.md#порядок-рефакторинга) |
| DoD4 | Для каждого сценария доступны условия, действия и ожидаемое поведение. Ниже приведены результаты выполненных проверок и ссылка на будущие прогоны. [Матрица регрессий](refactoring-plan.md#матрица-регрессий), [выполненные проверки](#выполненные-проверки) |

## Выполненные проверки

- `node docs/audit/site-solid/inventory/inventory.mjs check` на Node.js 26.13.1 подтвердил 27 файлов, 5 435 объявлений и 5 832 обращения к свойствам. Пропусков при сверке не обнаружено. [Воспроизведение](inventory/README.md#воспроизведение)
- `node --test docs/audit/site-solid/inventory/inventory.test.mjs docs/audit/site-solid/{entrypoints,interface-modes,catalog,viewers,notes,rendering,refactoring-plan}.test.mjs` прошёл 41 тест, включая обнаружение удалённой записи файла и объявления на временных копиях, покрытие отчётами и связи плана.
- `node --test docs/audit/site-solid/README.test.mjs` прошёл 6 тестов. Проверены маршруты от файлов и объявлений к отчётам и плану, доказательства по AC и DoD, локальные ссылки и якоря.
- Проверка синтаксиса 22 модулей через `node --check` и проверка конфигурации через `docker compose --env-file .env.dev config --quiet` прошли.
- Headless Chromium 158 загрузил стенды с локального сервера Python HTTP. Для каждой из тем Default и Win-55 отобразились 59 canvas на Desktop и 37 на Pocket. [Стенд Desktop](../../design-system/index.html), [стенд Pocket](../../pocket-design-system/index.html)
- Локальный nginx вернул HTTP 200 для `/` и `/content/`, HTTP 404 и SSI-метаданные для отсутствующего URL. При переходе на `/?open=about.md` запрос `/content/about.md` вернул HTTP 200 в обоих режимах. Chromium через CDP зафиксировал на Desktop при ширине 1280 px `tabindex="0"` у canvas и 9 DOM-контролов, в Pocket при ширине 390 px и эмуляции сенсорного устройства `tabindex="-1"` и 4 DOM-контрола. На странице ошибки canvas заменил резервное сообщение, а метатег сохранил статус 404. В браузерных проверках сайта необработанных исключений не зафиксировано. [Точки входа и страница ошибки](entrypoints.md), [настройка локального запуска](refactoring-plan.md#запланированные-проверки)

## Запланированные проверки

Полные прогоны G01–G13 запланированы на рефакторинг. Для каждого сценария, затронутого шагом, сначала зафиксируйте поведение на исходной версии, затем повторите указанные действия на изменённой версии. [Матрица регрессий](refactoring-plan.md#матрица-регрессий)
