// Source unique de vérité pour les offres publiques VENDORA.
// Montants en FCFA (XOF). Annuel = 10 mensualités, soit 2 mois offerts.
const PLANS = [
  { id: 'free', name: 'Gratuit', monthlyPriceXof: 0, annualPriceXof: 0, productLimit: 10, staffLimit: 1, features: ['1 boutique en ligne', '10 produits maximum', 'Gestion des commandes', 'Messagerie clients', 'Statistiques de base', 'Assistant IA limité'] },
  { id: 'pro', name: 'Pro', monthlyPriceXof: 5000, annualPriceXof: 50000, productLimit: null, staffLimit: 1, features: ['Produits illimités', 'Boutique personnalisable', 'Gestion avancée des stocks', 'Suivi des ventes et commandes', 'Assistant IA vendeur avancé', 'Réponses automatiques configurables', 'Statistiques détaillées', 'Support prioritaire'] },
  { id: 'business', name: 'Business', monthlyPriceXof: 12000, annualPriceXof: 120000, productLimit: null, staffLimit: null, features: ['Tous les avantages Pro', 'Plusieurs employés', 'Gestion avancée des commandes', 'Automatisation IA renforcée', 'Gestion avancée des clients', 'Rapports commerciaux avancés', 'Personnalisation approfondie', 'Assistance prioritaire renforcée'] }
];
module.exports = { PLANS };
