// המילים בעברית של כל כשל (failureMessages.ts).

import type { FailureMessages } from './failureMessages.ts';

export const heFailures: FailureMessages = {
  codes: {
    plan_inactive: 'המסלול שלכם ב TensorPass אינו פעיל. בחרו מסלול בתוך {wallet} כדי להמשיך להשתמש בו.',
    plan_budget_spent: 'המסלול שלכם ב TensorPass ניצל את התקציב של החודש. עברו למסלול גדול יותר בתוך {wallet}, או '
      + 'המתינו לחודש הבא.',
    plan_level_not_included: 'המסלול שלכם ב TensorPass אינו כולל את רמת הבינה הזו. בחרו רמה אחרת בתוך {wallet}, או '
      + 'עברו למסלול גדול יותר.',
    account_signed_out: '{account} ניתק אתכם. התחברו שוב ל {account} בתוך {wallet}, ואז נסו שוב.',
    account_key_invalid: '{account} דחה את מפתח הגישה שלכם. החליפו אותו בתוך {wallet}, ואז נסו שוב.',
    account_no_credit: 'בחשבון {account} שלכם לא נשאר קרדיט. הוסיפו קרדיט אצל {account}, או בחרו חשבון אחר בתוך '
      + '{wallet}.',
    account_limit: '{account} הגיע למגבלת השימוש שלו כרגע. נסו שוב מאוחר יותר, או בחרו חשבון אחר בתוך {wallet}.',
    conversation_too_long: 'השיחה הזו ארוכה ממה ש {account} יכול לקרוא. התחילו שיחה חדשה, או שלחו פחות קבצים.',
    provider_down: '{account} לא עונה כרגע. נסו שוב בעוד רגע.',
    provider_unreachable: 'אין חיבור אל {account}. בדקו את החיבור לאינטרנט, ואז נסו שוב.',
    model_unavailable: '{account} לא מציע את המודל הזה. בחרו מודל אחר לאתר הזה בתוך {wallet}.',
    provider_refused: '{account} לא הצליח לענות על השאלה הזו. נסו שוב, או בחרו חשבון אחר בתוך {wallet}.',
    answer_interrupted: 'התשובה נעצרה לפני הסוף. שאלו שוב כדי לקבל את התשובה המלאה.',
    site_busy: 'האתר הזה שואל יותר מדי שאלות בבת אחת. המתינו רגע, ואז נסו שוב.',
    site_daily_limit: 'האתר הזה ניצל את הבינה המלאכותית שמותר לו להשתמש בה היום. הגדילו את המגבלה היומית שלו '
      + 'בהגדרות של {wallet}, או נסו שוב מחר.',
    site_dictation_limit: 'האתר הזה ניצל את דקות ההכתבה שלו להיום. הקלידו את השאלה, או הגדילו את המגבלה בהגדרות של '
      + '{wallet}.',
    wallet_locked: '{wallet} נעול. פתחו את הנעילה, ואז נסו שוב.',
    wallet_not_set_up: '{wallet} עדיין לא הוגדר. פתחו את {wallet} כדי להגדיר אותו, ואז נסו שוב.',
    no_account: 'ב {wallet} עדיין אין חשבון בינה מלאכותית. הוסיפו חשבון בתוך {wallet}, ואז נסו שוב.',
    account_removed: 'החשבון שענה הוסר מתוך {wallet}. שאלו שוב כדי לקבל תשובה מחשבון אחר.',
    site_not_connected: 'האתר הזה עדיין לא מחובר לבינה המלאכותית שלכם. חברו אותו, ואז נסו שוב.',
    approval_needed: '{wallet} ממתין לאישור שלכם לאתר הזה. לחצו על חיבור הבינה המלאכותית כדי לאשר אותו.',
    site_declined: 'דחיתם את האתר הזה בתוך {wallet}. חברו אותו שוב כדי לאשר אותו.',
    wallet_window_closed: 'החלון של {wallet} נסגר לפני הסוף. חברו שוב כדי לסיים.',
    wallet_stopped: '{wallet} נעצר לפני הסוף. נסו שוב.',
    answer_stopped: 'התשובה נעצרה בתוך {wallet}. שאלו שוב כשתהיו מוכנים.',
    wallet_updated: '{wallet} עודכן. טענו מחדש את הדף כדי להמשיך להשתמש בו.',
    wallet_error: '{wallet} לא הצליח לענות. נסו שוב בעוד רגע.',
    dictation_unavailable: '{account} לא מקבל הכתבה. הקלידו את השאלה, או בחרו בתוך {wallet} חשבון שמקבל הכתבה.',
    site_tools_failed: 'הכלים של האתר הזה לא מגיבים. נסו שוב בעוד רגע.',
    tool_images_unsupported: '{account} לא יכול לראות את התמונות שהכלים של האתר הזה החזירו. בחרו בתוך {wallet} '
      + 'מודל שקורא תמונות, ונסו שוב.',
  },
  local: {
    approval_needed: 'TensorPass ממתין לאישור שלכם לאתר הזה. הקישו על ההתראה של TensorPass כדי לאשר אותו.',
    wallet_window_closed: 'TensorPass נסגר לפני הסוף. הקישו שוב על שימוש ב TensorPass כדי לסיים.',
    wallet_stopped: 'TensorPass הפסיק להגיב בטלפון הזה. פתחו את TensorPass, ואז נסו שוב.',
  },
  web: {
    plan_inactive: 'המסלול שלכם ב TensorPass אינו פעיל. בחרו מסלול כדי להמשיך להשתמש בו.',
    plan_budget_spent: 'המסלול שלכם ב TensorPass ניצל את התקציב של החודש. עברו למסלול גדול יותר, או המתינו לחודש '
      + 'הבא.',
    plan_level_not_included: 'המסלול שלכם ב TensorPass אינו כולל את רמת הבינה הזו. עברו למסלול גדול יותר כדי '
      + 'להשתמש בה.',
    account_signed_out: '{account} ניתק אתכם. חברו שוב את הבינה המלאכותית כדי להתחבר.',
    account_no_credit: 'בחשבון {account} שלכם לא נשאר קרדיט. הוסיפו קרדיט בכתובת '
      + 'https://openrouter.ai/settings/credits, או התנתקו כדי לחבר חשבון אחר.',
    account_limit: '{account} הגיע למגבלת השימוש שלו כרגע. נסו שוב מאוחר יותר.',
    model_unavailable: '{account} לא מציע את המודל שהאתר הזה משתמש בו. חברו חשבון אחר, או נסו שוב מאוחר יותר.',
    provider_refused: '{account} לא הצליח לענות על השאלה הזו. נסו שוב בעוד רגע.',
    dictation_unavailable: '{account} לא מקבל הכתבה. הקלידו את השאלה במקום זאת.',
    tool_images_unsupported: '{account} לא יכול לראות את התמונות שהכלים של האתר הזה החזירו. שאלו שאלה שלא '
      + 'צריכה תמונות.',
  },
  generic: 'משהו השתבש. נסו שוב בעוד רגע.',
};
