-- A share house's flat house fee usually covers water, power and gas. The first guess, 0.45, hid
-- rooms that fit a firm budget only because the advert did not mention utilities.
UPDATE public.fee_priors SET p_zero = 0.85
WHERE home_type = 'share_house' AND fee = 'utilities' AND n = 0;
UPDATE public.fee_priors SET guess = jsonb_set(guess, '{pZero}', '0.85')
WHERE home_type = 'share_house' AND fee = 'utilities' AND guess IS NOT NULL;
