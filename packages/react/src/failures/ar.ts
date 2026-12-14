// الكلمات العربية لكل إخفاق (failureMessages.ts).

import type { FailureMessages } from './failureMessages.ts';

export const arFailures: FailureMessages = {
  codes: {
    plan_inactive: 'خطة TensorPass الخاصة بك غير مفعّلة. اختر خطة في {wallet} لمواصلة استخدامها.',
    plan_budget_spent: 'استهلكت خطة TensorPass الخاصة بك ميزانية هذا الشهر. انتقل إلى خطة أكبر في {wallet}، أو '
      + 'انتظر الشهر القادم.',
    plan_level_not_included: 'لا تشمل خطة TensorPass الخاصة بك هذا المستوى من الذكاء. اختر مستوى آخر في {wallet}، '
      + 'أو انتقل إلى خطة أكبر.',
    account_signed_out: 'سجّل {account} خروجك. سجّل الدخول إلى {account} مرة أخرى في {wallet}، ثم حاول مرة أخرى.',
    account_key_invalid: 'رفض {account} مفتاح الوصول الخاص بك. استبدله في {wallet}، ثم حاول مرة أخرى.',
    account_no_credit: 'لم يبقَ رصيد في حساب {account} الخاص بك. أضف رصيدًا لدى {account}، أو اختر حسابًا آخر في '
      + '{wallet}.',
    account_limit: '{account} بلغ حد الاستخدام في الوقت الحالي. حاول مرة أخرى لاحقًا، أو اختر حسابًا آخر في '
      + '{wallet}.',
    conversation_too_long: 'هذه المحادثة أطول مما يستطيع {account} قراءته. ابدأ محادثة جديدة، أو أرسل ملفات أقل.',
    provider_down: '{account} لا يجيب الآن. حاول مرة أخرى بعد قليل.',
    provider_unreachable: 'تعذّر الوصول إلى {account}. تحقّق من اتصالك بالإنترنت، ثم حاول مرة أخرى.',
    model_unavailable: 'لا يوفّر {account} هذا النموذج. اختر نموذجًا آخر لهذا الموقع في {wallet}.',
    provider_refused: 'لم يتمكّن {account} من الإجابة عن هذا السؤال. حاول مرة أخرى، أو اختر حسابًا آخر في {wallet}.',
    answer_interrupted: 'توقفت الإجابة قبل نهايتها. اسأل مرة أخرى للحصول على الإجابة كاملة.',
    site_busy: 'يطرح هذا الموقع أسئلة كثيرة في وقت واحد. انتظر قليلًا، ثم حاول مرة أخرى.',
    site_daily_limit: 'استهلك هذا الموقع ما يُسمح له باستخدامه من الذكاء الاصطناعي اليوم. ارفع حدّه اليومي في '
      + 'إعدادات {wallet}، أو حاول مرة أخرى غدًا.',
    site_dictation_limit: 'استهلك هذا الموقع دقائق الإملاء المخصّصة له اليوم. اكتب سؤالك، أو ارفع الحد في إعدادات '
      + '{wallet}.',
    wallet_locked: '{wallet} مقفل. افتح قفله، ثم حاول مرة أخرى.',
    wallet_not_set_up: 'لم يتم إعداد {wallet} بعد. افتح {wallet} لإعداده، ثم حاول مرة أخرى.',
    no_account: 'لا يوجد في {wallet} أي حساب ذكاء اصطناعي بعد. أضف حسابًا في {wallet}، ثم حاول مرة أخرى.',
    account_removed: 'أُزيل الحساب الذي كان يجيب من {wallet}. اسأل مرة أخرى لتحصل على إجابة من حساب آخر.',
    site_not_connected: 'هذا الموقع غير مرتبط بالذكاء الاصطناعي الخاص بك بعد. اربطه، ثم حاول مرة أخرى.',
    approval_needed: 'ينتظر {wallet} موافقتك على هذا الموقع. انقر على اربط الذكاء الاصطناعي الخاص بك للموافقة عليه.',
    site_declined: 'رفضت هذا الموقع في {wallet}. اربطه مرة أخرى للموافقة عليه.',
    wallet_window_closed: 'أُغلقت نافذة {wallet} قبل النهاية. اربط الموقع مرة أخرى للإنهاء.',
    wallet_stopped: 'توقف {wallet} قبل النهاية. حاول مرة أخرى.',
    answer_stopped: 'أُوقفت الإجابة في {wallet}. اسأل مرة أخرى متى شئت.',
    wallet_updated: 'تم تحديث {wallet}. أعد تحميل هذه الصفحة لمواصلة استخدامه.',
    wallet_error: 'لم يتمكّن {wallet} من الإجابة. حاول مرة أخرى بعد قليل.',
    dictation_unavailable: 'لا يقبل {account} الإملاء. اكتب سؤالك، أو اختر في {wallet} حسابًا يقبل الإملاء.',
    site_tools_failed: 'أدوات هذا الموقع لا تستجيب. حاول مرة أخرى بعد قليل.',
    tool_images_unsupported: 'لا يستطيع {account} رؤية الصور التي أعادتها أدوات هذا الموقع. اختر في {wallet} '
      + 'نموذجًا يقرأ الصور، ثم حاول مرة أخرى.',
  },
  local: {
    approval_needed: 'ينتظر TensorPass موافقتك على هذا الموقع. اضغط على إشعار TensorPass للموافقة عليه.',
    wallet_window_closed: 'أُغلق TensorPass قبل النهاية. اضغط على استخدام TensorPass مرة أخرى للإنهاء.',
    wallet_stopped: 'توقف TensorPass عن الاستجابة على هذا الهاتف. افتح TensorPass، ثم حاول مرة أخرى.',
  },
  web: {
    plan_inactive: 'خطة TensorPass الخاصة بك غير مفعّلة. اختر خطة لمواصلة استخدامها.',
    plan_budget_spent: 'استهلكت خطة TensorPass الخاصة بك ميزانية هذا الشهر. انتقل إلى خطة أكبر، أو انتظر الشهر '
      + 'القادم.',
    plan_level_not_included: 'لا تشمل خطة TensorPass الخاصة بك هذا المستوى من الذكاء. انتقل إلى خطة أكبر '
      + 'لاستخدامه.',
    account_signed_out: 'سجّل {account} خروجك. اربط الذكاء الاصطناعي الخاص بك مرة أخرى لتسجيل الدخول.',
    account_no_credit: 'لم يبقَ رصيد في حساب {account} الخاص بك. أضف رصيدًا عبر '
      + 'https://openrouter.ai/settings/credits، أو سجّل الخروج لتربط حسابًا آخر.',
    account_limit: '{account} بلغ حد الاستخدام في الوقت الحالي. حاول مرة أخرى لاحقًا.',
    model_unavailable: 'لا يوفّر {account} النموذج الذي يستخدمه هذا الموقع. اربط حسابًا آخر، أو حاول مرة أخرى لاحقًا.',
    provider_refused: 'لم يتمكّن {account} من الإجابة عن هذا السؤال. حاول مرة أخرى بعد قليل.',
    dictation_unavailable: 'لا يقبل {account} الإملاء. اكتب سؤالك بدلًا من ذلك.',
    tool_images_unsupported: 'لا يستطيع {account} رؤية الصور التي أعادتها أدوات هذا الموقع. اطرح سؤالًا لا يحتاج '
      + 'إلى صور.',
  },
  generic: 'حدث خطأ ما. حاول مرة أخرى بعد قليل.',
};
