// ===== PHẦN DÙNG CHUNG (Node để thử + Apps Script) =====
var CFG = {
  THE:{app:'TbhFbOIwyan0gqs97jplKXyJgEg',table:'tblJEamsxQsjA6EM',fields:['Mã phiếu','Ngày lên yêu cầu','Salon','GDKV','Nhân viên CSVC','Tầng','Khu vực','Nhóm thiết bị','Tên thiết bị','Mô tả sơ bộ','Mô tả chi tiết','(A) Mức độ ảnh hưởng','Trạng thái duyệt','(L) Chi phí dự kiến','Thời gian cần để xử lý (h)','Ngày hoàn thành dự kiến','(NT1) Trạng thái xử lý thẻ của CSVC báo trong ngày','(NT3) Chi phí xử lý thẻ thực tế','Thời gian hoàn thành thực tế','Trạng thái thanh toán','Trạng thái xử lý','(I) Tổng tổn thất/ngày','Tình trạng']},
  CP:{app:'VnKPbnhjpahkons83e6lqBQqgvd',table:'tblTWEGlrZ1GGw8G',fields:['Request No.','Trạng thái','Cấp duyệt tiếp theo','Người duyệt tiếp theo','Ngày xin','Chi phí của năm','Chi phí của tháng','Tên Salon/Bộ phận','Giám đốc khu vực','Phân loại chi phí','Mã phiếu CSVC','Phân bổ CP CSVC','Số tiền tạm ứng','Trạng thái thanh toán','Diễn giải chi tiết','SM / Người phụ trách','VAT'],
      filter:{conjunction:'and',conditions:[{field_name:'Phân loại chi phí',operator:'is',value:['CP CSVC']}]}},
  // 3.2 Salon nghiệm thu: mỗi thẻ 1 phiếu (tạo sẵn); xong = "Trạng thái nghiệm thu" Đã hoàn thành, mốc = "Ngày hoàn thành"
  NT:{app:'TbhFbOIwyan0gqs97jplKXyJgEg',table:'tblua9jyyP8VKRyA',fields:['Mã phiếu','Trạng thái nghiệm thu','Ngày hoàn thành'],
      filter:{conjunction:'and',conditions:[{field_name:'Trạng thái nghiệm thu',operator:'isNotEmpty',value:[]}]}}
};
function flat(v){
  if(v===null||v===undefined) return '';
  if(typeof v==='number'||typeof v==='string'||typeof v==='boolean') return v;
  if(Array.isArray(v)) return v.map(function(x){return flat(x);}).filter(function(x){return x!=='';}).join(', ');
  if(typeof v==='object'){
    if('value' in v && 'type' in v) return flat(v.value);
    if('text' in v) return v.text;
    if('name' in v) return v.name;
    if('link' in v) return v.link;
  }
  return JSON.stringify(v);
}
function flatRecords(items,fields){return items.map(function(it){var o={_id:it.record_id};fields.forEach(function(f){o[f]=flat(it.fields[f]);});return o;});}
if(typeof module!=='undefined') module.exports={CFG:CFG,flat:flat,flatRecords:flatRecords};
