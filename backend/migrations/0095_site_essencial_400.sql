-- Site Essencial passa de R$ 300 para R$ 400. Pedidos já feitos guardam o valor deles.
update public.products
   set price_cents = 40000
 where slug = 'site-essencial' and price_cents = 30000;
