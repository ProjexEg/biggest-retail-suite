import type {MetadataRoute} from 'next';
export default function manifest():MetadataRoute.Manifest{return {name:'BIGGEST Retail Suite',short_name:'BIGGEST',description:'إدارة الفروع والمخازن والمبيعات',start_url:'/',display:'standalone',background_color:'#f5f4ef',theme_color:'#172923',icons:[{src:'/brand/brand-mark.png',sizes:'512x512',type:'image/png'}]};}
