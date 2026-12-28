export function accountEmail(value){
  if(typeof value!=='string')return '';
  const email=value.trim().toLowerCase(),[local,domain,extra]=email.split('@');
  return email.length<=254&&extra===undefined&&local.length<=64&&
    /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)&&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(domain??'')?email:'';
}

export const validPassword=value=>typeof value==='string'&&value.length>=12&&value.length<=128;
