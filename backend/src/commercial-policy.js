// Catalogue officiel des abonnements VENDORA. Aucun forfait gratuit permanent.
const TRIAL_DAYS = 15;
const PLANS = [
 { id:'pro', name:'Pro', monthlyPriceXof:5000, annualPriceXof:50000, productLimit:null, staffLimit:1, features:['Boutique personnalisable','Gestion avancée des stocks','Suivi des ventes et commandes','Assistant IA vendeur','Statistiques détaillées','Support prioritaire'] },
 { id:'business', name:'Business', monthlyPriceXof:12000, annualPriceXof:120000, productLimit:null, staffLimit:null, features:['Tous les avantages Pro','Produits illimités','Messagerie client intégrée','Configuration des réponses et messages','Réponses automatiques configurables','Assistant IA vendeur avancé','Plusieurs employés','Gestion avancée des commandes','Automatisation IA renforcée','Gestion avancée des clients','Rapports commerciaux avancés','Personnalisation approfondie','Assistance prioritaire renforcée'] }
];
module.exports={PLANS,TRIAL_DAYS};
