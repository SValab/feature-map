'use strict';

const reportPanel = (data) => `<aside class="report"${data}><details><summary>Report a problem</summary>
<label>Which part?<select class="part"></select></label>
<label>What is wrong, in your words?<textarea class="words" rows="3"></textarea></label>
<label>Your report<textarea class="text" rows="11" readonly></textarea></label>
<p><button type="button">Copy</button> <span role="status"></span></p>
<p class="meta">Copy this and send it to whoever looks after the product, the way you usually would.</p>
</details></aside>`;

module.exports = { reportPanel };
