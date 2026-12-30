# Infinite Scroll QA

Tables for checking `infinite_scroll`, frozen totals and table performance.

What to look for: the header and totals stay in view, columns keep their width, scrolling past the end of a table moves on to the page, and "Back to top" and sorting return to the first row.

## Every row of a table, loaded as you scroll

Rows arrive 500 at a time. Drag the scrollbar to the end: only the rows there are loaded.

{% table
    data="demo.daily_orders"
    title="All daily orders"
    infinite_scroll=true
    search=true
/%}

## Grand total at the bottom, subtotals after their rows

The subtotals of the month and category in view stack above the grand total.

{% table
    data="demo.daily_orders"
    title="Sales by month, category and day"
    infinite_scroll=true
%}
{% dimension value="date" date_grain="month" title="Month" /%}
{% dimension value="category" /%}
{% dimension value="date" date_grain="day" title="Day" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" /%}
{% measure value="sum(transactions)" title="Orders" fmt="num0" /%}
{% /table %}

## Collapsible groups

The month and day in view stay under the header. Collapse one from there: the table stays at that group.

{% table
    data="demo.daily_orders"
    title="Collapsible"
    infinite_scroll=true
    collapsible=true
    collapsed=false
%}
{% dimension value="date" date_grain="month" title="Month" /%}
{% dimension value="date" date_grain="day" title="Day" /%}
{% dimension value="category" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" sort="desc" /%}
{% measure value="sum(transactions)" title="Orders" fmt="num0" viz="bar" /%}
{% measure value="avg(avg_transaction_value)" title="Avg Ticket" fmt="usd2" viz="color" /%}
{% /table %}

## Pivot with the total on top and a frozen column

Scroll sideways on a narrow screen: no category label may show above the frozen column.

{% table
    data="demo.daily_orders"
    title="Daily sales by category"
    infinite_scroll=true
    max_height=300
    total_position="top"
    freeze_columns=1
    row_shading=true
%}
{% dimension value="date" date_grain="day" title="Day" /%}
{% pivot value="category" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" /%}
{% measure value="sum(transactions)" title="Orders" fmt="num0" /%}
{% /table %}

## Rows of different heights

{% table
    data="demo.daily_orders"
    title="Wrapped text"
    infinite_scroll=true
    wrap=true
    max_height=360
%}
{% dimension value="date" date_grain="day" title="Day" /%}
{% dimension value="case when transactions % 7 = 0 then 'A longer note about this day that wraps over several lines in a narrow column, so that its row is taller than the others' else 'Short note' end" title="Note" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" /%}
{% /table %}

## Totals that scroll with the rows

{% table
    data="demo.daily_orders"
    title="Nothing frozen but the header"
    infinite_scroll=true
    freeze_total_row=false
    freeze_subtotal_rows=false
    max_height=300
%}
{% dimension value="date" date_grain="month" title="Month" /%}
{% dimension value="category" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" /%}
{% /table %}

## A table that fits

Looks the same as without `infinite_scroll`.

{% table
    data="demo.daily_orders"
    title="Sales by category"
    infinite_scroll=true
%}
{% dimension value="category" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" /%}
{% /table %}

## Performance without infinite scroll

The same collapsible groups with every row on the page. Expand and collapse a month.

{% table
    data="demo.daily_orders"
    title="Every row drawn"
    collapsible=true
    collapsed=false
    where="date >= '2024-10-01'"
%}
{% dimension value="date" date_grain="month" title="Month" /%}
{% dimension value="date" date_grain="day" title="Day" /%}
{% dimension value="category" /%}
{% measure value="sum(total_sales)" title="Sales" fmt="usd0k" sort="desc" /%}
{% measure value="sum(transactions)" title="Orders" fmt="num0" viz="bar" /%}
{% measure value="avg(avg_transaction_value)" title="Avg Ticket" fmt="usd2" viz="color" /%}
{% /table %}
