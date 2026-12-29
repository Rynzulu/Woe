import{r as e,t}from"./index-B-d_MxjH.js";function n(e){return String(e??``).replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}function r(e){return!e||!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(e)?``:`<div style="text-align:center;margin-bottom:6px;"><img src="${e}" alt="School Logo" style="height:48px;width:auto;display:inline-block;" /></div>`}function i(i,a,o){let s=o??t[i.kind]??`portrait`,c=e(s),l=``;return l=i.kind===`individual_work_plan`?function(e){let t=e.rows.map(e=>`
      <tr>
        <td style="font-weight:bold;">${n(e.keyResultArea)}</td>
        <td>${e.principalAccountabilities.map(e=>`- ${n(e)}`).join(`<br/>`)}</td>
        <td>${e.targetsPerformanceStandards.map(e=>`- ${n(e)}`).join(`<br/>`)}</td>
        <td>${e.scheduleOfActivities.map(e=>`- ${n(e)}`).join(`<br/>`)}</td>
        <td style="text-align:center;">${n(e.rating)}</td>
      </tr>`).join(``);return`
    <div style="text-align:center;margin-bottom:10px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-weight:bold;text-decoration:underline;font-size:12pt;">${n(e.schoolName).toUpperCase()}</p>
      <p style="margin:2px 0;font-weight:bold;text-decoration:underline;font-size:11pt;">INDIVIDUAL WORK PLAN</p>
      <p style="margin:2px 0;font-size:9pt;">(To be attached to all appraisal as may be appropriate)</p>
    </div>
    <table class="plain-meta">
      <tr>
        <td colspan="2"><strong>NAME OF JOB HOLDER:</strong> <u>${n(e.jobHolderName)}</u></td>
        <td colspan="2"><strong>WORK PLAN PERIOD:</strong> <u>${n(e.workPlanPeriod)}</u></td>
      </tr>
      <tr>
        <td><strong>JOB TITLE:</strong> <u>${n(e.jobTitle)}</u></td>
        <td><strong>TS No:</strong> <u>${n(e.tsNumber)}</u></td>
        <td><strong>EMPLOYEE No:</strong> <u>${n(e.employeeNumber||`____________`)}</u></td>
        <td><strong>DEPARTMENT/SECTION:</strong> <u>${n(e.departmentSection)}</u></td>
      </tr>
      <tr>
        <td colspan="4"><strong>JOB PURPOSE (AS IN THE JOB DESCRIPTION):</strong> <u>${n(e.jobPurpose)}</u></td>
      </tr>
    </table>
    <table class="data-table" style="margin-top:8px;">
      <thead>
        <tr>
          <th style="width:13%;">KEY RESULT AREA</th>
          <th style="width:27%;">PRINCIPAL ACCOUNTABILITIES</th>
          <th style="width:27%;">TARGETS / PERFORMANCE STANDARDS</th>
          <th style="width:25%;">SCHEDULE OF ACTIVITIES</th>
          <th style="width:8%;">RATING</th>
        </tr>
      </thead>
      <tbody>${t}</tbody>
    </table>
    <table class="sig-table" style="margin-top:20px;">
      <tr>
        <td><strong>JOB HOLDER'S NAME:</strong> ${n(e.jobHolderName)}</td>
        <td><strong>SIGNATURE:</strong> ________________________</td>
        <td><strong>DATE:</strong> ______________</td>
      </tr>
      <tr>
        <td><strong>SUPERVISOR'S NAME:</strong> ${n(e.supervisorName||`________________________`)}</td>
        <td><strong>SIGNATURE:</strong> ________________________</td>
        <td><strong>DATE:</strong> ______________</td>
      </tr>
      <tr>
        <td><strong>COUNTERSIGNING OFFICER'S NAME:</strong> ${n(e.countersigningOfficerName||`________________________`)}</td>
        <td><strong>SIGNATURE:</strong> ________________________</td>
        <td><strong>DATE:</strong> ______________</td>
      </tr>
    </table>
    <p style="text-align:center;font-size:8.5pt;margin-top:14px;"><strong>Supervisor's key for rating:</strong> Above Target 3 &nbsp;&nbsp;&nbsp;&nbsp; On Target 2 &nbsp;&nbsp;&nbsp;&nbsp; Below Target 1</p>
  `}(i):i.kind===`scheme`?function(e){let t=e.term.replace(/[^0-9]/g,``)||e.term,i=e.rows.map(e=>e.isMilestoneRow?`
        <tr>
          <td style="text-align:center;font-weight:bold;">${e.week}</td>
          <td style="text-align:center;">${n(e.date||``)}</td>
          <td colspan="9" style="text-align:center;font-weight:bold;">${n(e.milestoneLabel||e.topic||`REVISION`)}</td>
        </tr>`:`
        <tr>
          <td style="text-align:center;">${e.week}</td>
          <td>${n(e.date||``)}</td>
          <td>${n(e.topic)}</td>
          <td>${n(e.subTopic)}</td>
          <td>${n(e.specificOutcome||e.specificCompetences)}</td>
          <td>${n(e.content||e.expectedStandard||``)}</td>
          <td>${e.learningActivities.map(e=>`• ${n(e)}`).join(`<br/>`)}</td>
          <td>${n(e.tlMaterials)}</td>
          <td>${n(e.assessmentMethods||e.tlMethods||``)}</td>
          <td>${n(e.references)}</td>
          <td>${n(e.remarks||``)}</td>
        </tr>`).join(``);return`
    <div style="text-align:center;margin-bottom:12px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-size:13pt;font-weight:bold;letter-spacing:0.5px;">${n(e.schoolName).toUpperCase()}</p>
      <h1 style="margin:4px 0 2px;font-size:16pt;font-weight:bold;text-decoration:underline;">SCHEME OF WORK</h1>
      <p style="margin:2px 0 8px;font-size:11pt;font-weight:bold;">${n(e.subject).toUpperCase()}</p>
    </div>
    <table class="meta-table" style="text-align:center;">
      <tr>
        <td><span style="font-size:8pt;">GRADE</span><br/><strong>${n(e.grade)}</strong></td>
        <td><span style="font-size:8pt;">TERM</span><br/><strong>${n(t)}</strong></td>
        <td><span style="font-size:8pt;">ACADEMIC YEAR</span><br/><strong>${n(e.year)}</strong></td>
        <td><span style="font-size:8pt;">CURRICULUM</span><br/><strong>${n(e.framework)}</strong></td>
      </tr>
    </table>
    <table class="meta-table" style="margin-top:6px;">
      <tr>
        <td><strong>Teacher:</strong> ${n(e.teacherName)}</td>
        <td><strong>TS Number:</strong> ${n(e.tsNumber||`—`)}</td>
        <td><strong>Province / District:</strong> ${n(e.province)} / ${n(e.district)}</td>
      </tr>
      ${e.lessonsPerWeek||e.availablePeriods?`<tr>
              <td><strong>Teaching Weeks:</strong> ${e.weeksCount??e.rows.length}</td>
              <td><strong>Lessons / Week:</strong> ${e.lessonsPerWeek??`—`}</td>
              <td><strong>Available Periods:</strong> ${e.availablePeriods??`—`}</td>
            </tr>`:``}
    </table>
    <table class="sig-table" style="margin:12px 0;">
      <tr>
        <td style="text-align:center;">____________________________<br/><strong>Prepared by</strong><br/>Class Teacher · Date</td>
        <td style="text-align:center;">____________________________<br/><strong>Checked by</strong><br/>Senior Teacher / Head Teacher · Date</td>
      </tr>
    </table>
    <p style="font-weight:bold;font-size:10pt;margin:10px 0 5px;">TERM ${n(t)} — ${n(e.year)}</p>
    <table class="data-table">
      <thead>
        <tr>
          <th style="width:4%;text-align:center;">WK</th>
          <th style="width:8%;">DATE</th>
          <th style="width:9%;">TOPIC</th>
          <th style="width:9%;">SUBTOPIC</th>
          <th style="width:12%;">SPECIFIC OUTCOME / COMPETENCY</th>
          <th style="width:10%;">CONTENT</th>
          <th style="width:14%;">TEACHING &amp; LEARNING ACTIVITIES</th>
          <th style="width:9%;">TEACHING &amp; LEARNING MATERIALS</th>
          <th style="width:9%;">ASSESSMENT METHODS</th>
          <th style="width:9%;">REFERENCES</th>
          <th style="width:7%;">REMARKS</th>
        </tr>
      </thead>
      <tbody>${i}</tbody>
    </table>
  `}(i):i.kind===`lesson_plan`?function(e){let t=e.steps.map(e=>`
      <tr>
        <td><strong>${n(e.contentStage)}</strong><br/>(${e.durationMinutes} mins)</td>
        <td>${n(e.teacherActivity)}</td>
        <td>${n(e.learnersActivity)}</td>
        <td>${n(e.method)}</td>
      </tr>`).join(``);return`
    <div style="text-align:center;margin-bottom:8px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-size:13pt;font-weight:bold;letter-spacing:0.5px;">${n(e.schoolName).toUpperCase()}</p>
      <p style="margin:2px 0;font-size:11pt;font-weight:bold;letter-spacing:2px;text-decoration:underline;">LESSON PLAN</p>
    </div>
    <table class="data-table" style="margin-bottom:8px;">
      <tr>
        <td style="width:50%;"><strong>Teacher:</strong> ${n(e.teacherName)}</td>
        <td style="width:50%;"><strong>Date:</strong> ${n(e.date)}</td>
      </tr>
      <tr>
        <td><strong>Grade / Subject:</strong> ${n(e.grade)} · ${n(e.subject)} (${n(e.framework)})</td>
        <td><strong>Time / Duration:</strong> ${n(e.time)} (${e.durationMinutes} mins)</td>
      </tr>
      <tr>
        <td><strong>Topic:</strong> ${n(e.topic)}</td>
        <td><strong>No. of Pupils:</strong> ${n(e.noOfPupils)}</td>
      </tr>
      <tr>
        <td colspan="2"><strong>Sub-Topic:</strong> ${n(e.subTopic)}</td>
      </tr>
    </table>
    <div style="font-size:9.5pt;margin-bottom:8px;">
      <p style="margin:3px 0;"><strong>Learning Outcome / Objective:</strong> ${n(e.learningObjective||e.learningOutcomes[0]||e.lessonGoal||``)}</p>
      ${e.prerequisiteKnowledge?`<p style="margin:3px 0;"><strong>Previous Knowledge:</strong> ${n(e.prerequisiteKnowledge)}</p>`:``}
      <p style="margin:3px 0;"><strong>Teaching Aids:</strong> ${n(e.teachingAids)} &nbsp;|&nbsp; <strong>Reference:</strong> ${n(e.references||e.textbookReferences)}</p>
    </div>
    <h3 style="text-align:center;font-size:10.5pt;text-decoration:underline;margin:8px 0 5px;">LESSON DEVELOPMENT</h3>
    <table class="data-table">
      <thead>
        <tr>
          <th style="width:18%;text-align:center;">STAGE &amp; TIME</th>
          <th style="width:34%;text-align:center;">TEACHER ACTIVITY</th>
          <th style="width:32%;text-align:center;">LEARNER ACTIVITY</th>
          <th style="width:16%;text-align:center;">METHOD</th>
        </tr>
      </thead>
      <tbody>${t}</tbody>
    </table>
    <div style="font-size:9.5pt;margin-top:8px;">
      ${e.assessment?`<p style="margin:3px 0;"><strong>Assessment:</strong> ${n(e.assessment)}</p>`:``}
      ${e.conclusion?`<p style="margin:3px 0;"><strong>Conclusion:</strong> ${n(e.conclusion)}</p>`:``}
      <p style="margin:4px 0;"><strong>Homework</strong> (${n(e.homeworkInstructions||`Answer in your exercise book.`)} Due: ${n(e.homeworkDue||`Next lesson`)}):<br/>${e.homeworkQuestions.map((e,t)=>`${t+1}. ${n(e)}`).join(`<br/>`)}</p>
      <table class="plain-meta" style="margin-top:10px;">
        <tr>
          <td style="width:50%;vertical-align:top;"><strong>EVALUATION / REFLECTION</strong><br/>${e.reflection?n(e.reflection):`........................................................<br/>........................................................`}</td>
          <td style="width:50%;vertical-align:top;"><strong>HOD / SUPERVISOR REMARKS</strong><br/>........................................................<br/>........................................................</td>
        </tr>
      </table>
    </div>
  `}(i):i.kind===`weekly_forecast`?function(e){let t=e.term.replace(/[^0-9]/g,``)||e.term,i=e.rows.map((t,r)=>`
      <tr>
        <td style="text-align:center;font-weight:bold;">${r===0?e.weekNumber:``}</td>
        <td style="font-weight:bold;">${n(t.day)}</td>
        <td>${n(t.topic)}</td>
        <td>${n(t.subTopic)}</td>
        <td>${n(t.specificOutcomes)}</td>
        <td>${t.teachingLearningMaterials.map(n).join(`<br/>`)}</td>
        <td>${t.references.map(n).join(`<br/>`)}</td>
        <td>${t.tlTechniquesStrategies.map(n).join(`<br/>`)}</td>
        <td>${t.teachingAndLearningAids.map(n).join(`<br/>`)}</td>
        <td>${n(t.recordsOfWork)}</td>
        <td>${n(t.remarks)}</td>
      </tr>`).join(``);return`
    <div style="text-align:center;margin-bottom:10px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-weight:bold;text-decoration:underline;font-size:12pt;">${n(e.schoolName).toUpperCase()}</p>
      <p style="margin:2px 0;font-weight:bold;text-decoration:underline;font-size:11pt;">WEEKLY FORECAST</p>
    </div>
    <table class="plain-meta">
      <tr>
        <td><strong>NAME OF TEACHER:</strong> <u>${n(e.teacherName)}</u></td>
        <td><strong>TS No:</strong> <u>${n(e.tsNumber)}</u></td>
        <td><strong>WEEK BEGINNING:</strong> <u>${n(e.weekBeginning)}</u></td>
        <td><strong>WEEK ENDING:</strong> <u>${n(e.weekEnding)}</u></td>
      </tr>
      <tr>
        <td><strong>SUBJECT:</strong> <u>${n(e.subject)}</u></td>
        <td><strong>GRADE/CLASS:</strong> <u>${n(e.grade)}</u></td>
        <td><strong>TERM:</strong> <u>${n(t)}</u> &nbsp; <strong>WEEK:</strong> <u>${e.weekNumber}</u></td>
        <td><strong>YEAR:</strong> <u>${n(e.year)}</u></td>
      </tr>
    </table>
    <table class="data-table" style="margin-top:8px;">
      <thead>
        <tr>
          <th style="width:4%;">WK</th>
          <th style="width:8%;">DAY</th>
          <th style="width:8%;">TOPIC</th>
          <th style="width:8%;">SUB-TOPIC</th>
          <th style="width:12%;">SPECIFIC OUTCOMES</th>
          <th style="width:14%;">TEACHING &amp; LEARNING MATERIALS</th>
          <th style="width:12%;">REFERENCES</th>
          <th style="width:11%;">T/L TECHNIQUES &amp; STRATEGIES</th>
          <th style="width:13%;">TEACHING AND LEARNING AIDS</th>
          <th style="width:5%;">RECORDS OF WORK</th>
          <th style="width:5%;">REMARKS</th>
        </tr>
      </thead>
      <tbody>${i}</tbody>
    </table>
    <table class="sig-table" style="margin-top:16px;">
      <tr>
        <td><strong>PREPARED BY (CLASS TEACHER):</strong> <u>${n(e.teacherName)}</u></td>
        <td><strong>SIGNATURE:</strong> _____________________</td>
        <td><strong>DATE:</strong> ______________</td>
      </tr>
      <tr>
        <td><strong>CHECKED BY (SENIOR TEACHER / HEAD TEACHER):</strong> ___________________</td>
        <td><strong>SIGNATURE:</strong> _____________________</td>
        <td><strong>DATE:</strong> ______________</td>
      </tr>
    </table>
  `}(i):i.kind===`assessment`?function(e){let t=e.sectionA.map(e=>`
      <div style="margin-bottom:10px;">
        <p style="margin:0;"><strong>${e.number}.</strong> [1 mark]<br/>${n(e.question)}</p>
        <p style="margin:2px 0 0 18px;">
          <strong>A)</strong> ${n(e.options.A)}<br/>
          <strong>B)</strong> ${n(e.options.B)}<br/>
          <strong>C)</strong> ${n(e.options.C)}<br/>
          <strong>D)</strong> ${n(e.options.D)}
        </p>
      </div>`).join(``),i=e.sectionB.map(e=>`
      <div style="margin-bottom:14px;">
        <p style="margin:0;"><strong>${e.number}.</strong> [${e.marks} marks]<br/>${n(e.prompt)}</p>
        <p style="margin:14px 0 0;">____________________________________________________________________________________</p>
        <p style="margin:14px 0 0;">____________________________________________________________________________________</p>
        <p style="margin:14px 0 0;">____________________________________________________________________________________</p>
      </div>`).join(``),a=`
    <div style="page-break-before:always;"></div>
    <h2 style="text-align:center;text-decoration:underline;font-size:12pt;">ANSWER KEY - ${n(e.examTitle)}</h2>
    ${e.sectionA.map(e=>`
      <p style="margin:4px 0;"><strong>${e.number}. ${n(e.correctOption)}</strong><br/>
      <span style="margin-left:16px;">Explanation: ${n(e.explanation)}</span></p>`).join(``)}
    ${e.sectionB.map(e=>`
      <p style="margin:4px 0;"><strong>${e.number}. ${n(e.answerGuide)}</strong><br/>
      <span style="margin-left:16px;">Explanation: ${n(e.explanation)}</span></p>`).join(``)}
  `;return`
    <div style="text-align:center;margin-bottom:8px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-size:14pt;font-weight:bold;">${n(e.schoolName).toUpperCase()}</p>
      <p style="margin:2px 0;font-size:10pt;letter-spacing:1px;">${n(e.examTitle).toUpperCase()}</p>
      <p style="margin:4px 0;font-size:11pt;font-weight:bold;text-decoration:underline;">${n(e.subject).toUpperCase()} — ${n(e.grade).toUpperCase()}</p>
      <p style="margin:2px 0;font-size:10pt;"><strong>Time:</strong> ${n(e.durationLabel)} &nbsp;&nbsp;&nbsp; <strong>Total marks:</strong> ${e.totalMarks}</p>
    </div>
    <hr style="border-top:2px solid #000;border-bottom:1px solid #000;height:3px;" />
    <p style="margin:8px 0;font-size:10pt;"><strong>NAME:</strong> ........................................................................ &nbsp;&nbsp; <strong>CLASS:</strong> .............................</p>
    <table style="width:100%;margin-bottom:12px;">
      <tr>
        <td style="width:60%;vertical-align:top;padding-right:12px;">
          <div style="border:1px solid #000;padding:8px;font-size:9.5pt;">
            <strong>INSTRUCTIONS TO CANDIDATES</strong><br/>
            ${e.instructions.map(n).join(`<br/>`)}
          </div>
        </td>
        <td style="width:40%;vertical-align:top;">
          <table class="meta-table">
            <tr><th>SECTION</th><th>MARKS</th><th>SCORE</th></tr>
            <tr><td>Section A</td><td style="text-align:center;">${e.sectionAMarks}</td><td></td></tr>
            ${e.sectionBMarks>0?`<tr><td>Section B</td><td style="text-align:center;">${e.sectionBMarks}</td><td></td></tr>`:``}
            <tr><td><strong>TOTAL</strong></td><td style="text-align:center;"><strong>${e.totalMarks}</strong></td><td></td></tr>
          </table>
        </td>
      </tr>
    </table>
    <h3 style="font-size:11pt;border-bottom:2px solid #000;padding-bottom:2px;">Section A <span style="float:right;">${e.sectionAMarks} marks</span></h3>
    <p style="font-style:italic;font-size:9pt;margin-top:2px;">Answer all questions.</p>
    ${t}
    ${e.sectionB.length>0?`<h3 style="font-size:11pt;border-bottom:2px solid #000;padding-bottom:2px;margin-top:14px;">Section B <span style="float:right;">${e.sectionBMarks} marks</span></h3>
           <p style="font-style:italic;font-size:9pt;margin-top:2px;">Answer all questions.</p>
           ${i}`:``}
    <hr style="border-top:2px solid #000;margin-top:14px;" />
    <p style="text-align:center;font-weight:bold;letter-spacing:2px;font-size:9.5pt;">— END OF EXAMINATION —</p>
    ${a}
  `}(i):function(e){let t=e.sections.map(e=>`
      <div style="margin-top:10px;">
        <p style="margin:0 0 4px;font-weight:bold;font-size:10pt;">${n(e.heading)}</p>
        <ul style="margin:0 0 6px 18px;padding:0;">
          ${e.items.map(e=>`<li>${n(e)}</li>`).join(``)}
        </ul>
      </div>`).join(``),i=e.tableColumns.length>0?`
      <table class="data-table" style="margin-top:12px;">
        <thead>
          <tr>${e.tableColumns.map(e=>`<th>${n(e)}</th>`).join(``)}</tr>
        </thead>
        <tbody>
          ${e.tableRows.map(t=>`<tr>${e.tableColumns.map((e,r)=>`<td>${n(t[r]??``)}</td>`).join(``)}</tr>`).join(``)}
        </tbody>
      </table>`:``;return`
    <div style="text-align:center;margin-bottom:10px;">
      ${r(e.schoolLogoDataUrl)}
      <p style="margin:0;font-size:13pt;font-weight:bold;letter-spacing:0.5px;">${n(e.schoolName).toUpperCase()}</p>
      <p style="margin:2px 0;font-size:10.5pt;font-weight:bold;text-decoration:underline;">${n(e.title)}</p>
      <p style="margin:2px 0;font-size:9pt;">${n(e.subtitle)}</p>
    </div>
    <table class="plain-meta">
      <tr>
        <td><strong>TEACHER:</strong> ${n(e.teacherName)}</td>
        <td><strong>TERM / YEAR:</strong> ${n(e.term)} · ${n(e.year)}</td>
      </tr>
      <tr>
        <td><strong>SUBJECT:</strong> ${n(e.subject)}</td>
        <td><strong>GRADE:</strong> ${n(e.grade)} (${n(e.framework)})</td>
      </tr>
      <tr>
        <td colspan="2"><strong>TOPIC:</strong> ${n(e.topic)}</td>
      </tr>
    </table>
    <p style="margin:8px 0;font-size:9.5pt;">${n(e.summary)}</p>
    ${t}
    ${i}
  `}(i),`
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:w="urn:schemas-microsoft-com:office:word"
          xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8" />
        <title>${n(a)}</title>
        <style>
          @page Section1 {
            size: ${c.cssSize};
            mso-page-orientation: ${s};
            margin: 12mm;
          }
          div.Section1 { page: Section1; }
          body, p, td, th, li, h1, h2, h3 { font-family: "Times New Roman", Times, serif; }
          body { font-size: 10pt; color: #000; }
          table { width: 100%; border-collapse: collapse; }
          .plain-meta td { border: none; padding: 3px 4px; font-size: 9.5pt; vertical-align: bottom; }
          .meta-table td, .meta-table th, .data-table th, .data-table td {
            border: 1px solid #000;
            padding: 3px 5px;
            vertical-align: top;
            font-size: 8.5pt;
          }
          .data-table th { background-color: #f4f4f4; text-align: center; font-weight: bold; }
          .sig-table td { padding: 6px 4px; font-size: 9.5pt; border: none; }
        </style>
      </head>
      <body>
        <div class="Section1">${l}</div>
      </body>
    </html>
  `}function a(e,t,n){let r=i(e,t,n),a=new Blob([`﻿`,r],{type:`application/msword`}),o=URL.createObjectURL(a),s=document.createElement(`a`),c=t.replace(/[^a-zA-Z0-9-_]+/g,`_`).slice(0,60);s.href=o,s.download=`${c||`Document`}.doc`,document.body.appendChild(s),s.click(),document.body.removeChild(s),URL.revokeObjectURL(o)}export{n,a as r,i as t};