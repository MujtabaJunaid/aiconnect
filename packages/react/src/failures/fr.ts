// Les mots français de chaque échec (failureMessages.ts).

import type { FailureMessages } from './failureMessages.ts';

export const frFailures: FailureMessages = {
  codes: {
    plan_inactive: 'Votre forfait TensorPass n\'est pas actif. Choisissez un forfait dans {wallet} pour continuer à '
      + 'l\'utiliser.',
    plan_budget_spent: 'Votre forfait TensorPass a utilisé son budget de ce mois. Passez à un forfait supérieur dans '
      + '{wallet}, ou attendez le mois prochain.',
    plan_level_not_included: 'Votre forfait TensorPass ne comprend pas ce niveau d\'intelligence. Choisissez un '
      + 'autre niveau dans {wallet}, ou passez à un forfait supérieur.',
    account_signed_out: '{account} vous a déconnecté. Reconnectez-vous à {account} dans {wallet}, puis réessayez.',
    account_key_invalid: 'Votre clé d\'API {account} a été refusée. Remplacez-la dans {wallet}, puis réessayez.',
    account_no_credit: 'Votre compte {account} n\'a plus de crédit. Ajoutez du crédit chez {account}, ou choisissez '
      + 'un autre compte dans {wallet}.',
    account_limit: '{account} a atteint sa limite d\'utilisation pour le moment. Réessayez plus tard, ou choisissez '
      + 'un autre compte dans {wallet}.',
    conversation_too_long: 'Cette conversation est trop longue pour {account}. Commencez une '
      + 'nouvelle conversation, ou envoyez moins de fichiers.',
    provider_down: '{account} ne répond pas pour le moment. Réessayez dans un instant.',
    provider_unreachable: '{account} est injoignable. Vérifiez votre connexion internet, puis réessayez.',
    model_unavailable: '{account} ne propose pas ce modèle. Choisissez un autre modèle pour ce site dans {wallet}.',
    provider_refused: '{account} n\'a pas pu répondre à cette question. Réessayez, ou choisissez un autre compte '
      + 'dans {wallet}.',
    answer_interrupted: 'La réponse s\'est arrêtée avant la fin. Posez la question de nouveau pour obtenir la '
      + 'réponse complète.',
    site_busy: 'Ce site pose trop de questions à la fois. Patientez un instant, puis réessayez.',
    site_daily_limit: 'Ce site a utilisé l\'IA qu\'il peut utiliser aujourd\'hui. Augmentez sa limite quotidienne '
      + 'dans {wallet}, rubrique Réglages, ou réessayez demain.',
    site_dictation_limit: 'Ce site a utilisé ses minutes de dictée pour aujourd\'hui. Tapez votre question, ou '
      + 'augmentez la limite dans {wallet}, rubrique Réglages.',
    wallet_locked: '{wallet} est verrouillé. Déverrouillez-le, puis réessayez.',
    wallet_not_set_up: '{wallet} n\'est pas encore configuré. Ouvrez {wallet} pour le configurer, puis réessayez.',
    no_account: '{wallet} n\'a encore aucun compte d\'IA. Ajoutez-en un dans {wallet}, puis réessayez.',
    account_removed: 'Le compte qui répondait n\'est plus dans {wallet}. Posez la question de nouveau pour répondre '
      + 'avec un autre compte.',
    site_not_connected: 'Ce site n\'est pas encore connecté à votre IA. Connectez-le, puis réessayez.',
    approval_needed: '{wallet} attend votre accord pour ce site. Cliquez sur Connecter votre IA pour l\'approuver.',
    site_declined: 'Vous avez refusé ce site dans {wallet}. Connectez-le de nouveau pour l\'approuver.',
    wallet_window_closed: 'La fenêtre {wallet} s\'est fermée avant la fin. Connectez le site de nouveau pour '
      + 'terminer.',
    wallet_stopped: '{wallet} s\'est arrêté avant la fin. Réessayez.',
    answer_stopped: 'La réponse a été arrêtée dans {wallet}. Posez la question de nouveau quand vous le souhaitez.',
    wallet_updated: '{wallet} a été mis à jour. Rechargez cette page pour continuer à l\'utiliser.',
    wallet_error: '{wallet} n\'a pas pu répondre. Réessayez dans un instant.',
    dictation_unavailable: '{account} ne prend pas la dictée. Tapez votre question, ou choisissez dans {wallet} un '
      + 'compte qui la prend.',
    site_tools_failed: 'Les outils de ce site ne répondent pas. Réessayez dans un instant.',
    tool_images_unsupported: '{account} ne peut pas voir les images renvoyées par les outils de ce site. Dans '
      + '{wallet}, choisissez un modèle qui lit les images, puis réessayez.',
  },
  local: {
    approval_needed: 'TensorPass attend votre accord pour ce site. Touchez la notification de TensorPass pour '
      + 'l\'approuver.',
    wallet_window_closed: 'TensorPass s\'est fermé avant la fin. Touchez de nouveau Utiliser TensorPass pour terminer.',
    wallet_stopped: 'TensorPass ne répond plus sur ce téléphone. Ouvrez TensorPass, puis réessayez.',
  },
  web: {
    plan_inactive: 'Votre forfait TensorPass n\'est pas actif. Choisissez un forfait pour continuer à l\'utiliser.',
    plan_budget_spent: 'Votre forfait TensorPass a utilisé son budget de ce mois. Passez à un forfait supérieur, ou '
      + 'attendez le mois prochain.',
    plan_level_not_included: 'Votre forfait TensorPass ne comprend pas ce niveau d\'intelligence. Passez à un '
      + 'forfait supérieur pour l\'utiliser.',
    account_signed_out: '{account} vous a déconnecté. Connectez de nouveau votre IA pour vous reconnecter.',
    account_no_credit: 'Votre compte {account} n\'a plus de crédit. Ajoutez du crédit sur '
      + 'https://openrouter.ai/settings/credits, ou déconnectez-vous pour connecter un autre compte.',
    account_limit: '{account} a atteint sa limite d\'utilisation pour le moment. Réessayez plus tard.',
    model_unavailable: '{account} ne propose pas le modèle qu\'utilise ce site. Connectez un autre compte, ou '
      + 'réessayez plus tard.',
    provider_refused: '{account} n\'a pas pu répondre à cette question. Réessayez dans un instant.',
    dictation_unavailable: '{account} ne prend pas la dictée. Tapez plutôt votre question.',
    tool_images_unsupported: '{account} ne peut pas voir les images renvoyées par les outils de ce site. Posez '
      + 'une question qui n\'en a pas besoin.',
  },
  generic: 'Une erreur est survenue. Réessayez dans un instant.',
};
