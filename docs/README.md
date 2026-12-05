# توثيق دفتر الكاش (Cashdesk docs)

التوثيق مقسوم قسمين، وكل ملف فيهم بيقف لوحده (تقدر تقرا ملف واحد وتفهم منه من غير ما تفتح الباقي).

| المجلد | لمين | اللغة | ابدأ من |
| --- | --- | --- | --- |
| `business/` | صاحب التطبيق، صاحب المحل، الموظف، أي حد بيشرح المنتج أو بيبيعه | عربي | [business/README.md](business/README.md) |
| `technical/` | المطوّر اللي بيشتغل على الكود أو بينشره | إنجليزي | [technical/README.md](technical/README.md) |

## القاعدة

لو الكلام اللي بتكتبه صاحب محل أو صاحب التطبيق هو اللي هيقراه، يبقى مكانه `business/`.
لو الكلام لمطوّر (كود، قاعدة بيانات، سيرفر، نشر، اختبارات)، يبقى مكانه `technical/`.

## أهم حاجة قبل أي شغل

الكود الحقيقي هو المصدر. التوثيق ده مكتوب من الكود اللي على برانش `release` (الإصدار 1.1.1، بعد تقسيم الريبو لـ `web/` و`mobile/` و`docs/`).
لو لقيت التوثيق بيقول حاجة والكود بيعمل حاجة تانية، الكود هو الصح والتوثيق محتاج يتصلح.
أي حاجة مااتأكدش منها من الكود أو من الإعدادات مكتوب عليها **غير معروف** أو **TODO**، مش متخمّنة.

---

# Cashdesk docs (English)

Two audiences, two folders. Every file stands on its own.

- `business/` — Arabic. What the product is, who uses it, roles, features, subscription model, step-by-step flows, glossary.
- `technical/` — English. Architecture and hosting, repo layout, database schema, API reference, auth and roles, deploy and operations, testing, the Android wrapper, and the decision log.

Source of truth is the code on branch `release` (`web/` is the app and backend, `mobile/` is the Capacitor Android wrapper, `render.yaml` builds from `web/`). Anything that could not be verified from the code or the deployment setup is marked **unknown** or **TODO**, never guessed.
