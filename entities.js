function extractEntities(caption) {
  const text=String(caption||'').slice(0,5000);
  const place=text.match(/(?:^|,\s*|\b(?:in|at|near)\s+)([\p{L}\p{M} ]{2,60}?)\s+(?:temple|beach|fort|lake|मंदिर|किला)(?=\s|[,!.]|$)/iu)?.[1];
  const hotel=text.match(/(?:\bhotel|होटल)\s+([^,.\n]{1,60}?)(?=\s*(?:,|\.|\n|₹|rs\b|$))/iu)?.[1];
  const amount=text.match(/(?:₹|rs\.?|inr|रुपये)\s*(\d[\d,]*(?:\.\d{1,2})?)/i)?.[1];
  const transport=text.match(/\b(bus|train|auto|taxi|flight|metro)\b|ट्रेन|बस|टैक्सी/i)?.[0];
  const food=text.match(/(?:ate at|restaurant|dhaba|ढाबा)\s+([^,.\n]{1,60})/i)?.[1];
  return {Location:place?.trim(),HotelName:hotel,TransportType:transport,FoodPlace:food,
    ...(amount && [hotel,transport,food].filter(Boolean).length===1 ? {[hotel?'HotelPrice':food?'FoodPrice':'TransportPrice']:'₹'+amount.replaceAll(',','')} : {})};
}
if(typeof module!=='undefined') module.exports=extractEntities;
