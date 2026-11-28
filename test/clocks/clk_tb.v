`timescale 1ns/1ps
`default_nettype none

// Aplica stim.hex (un valor por período: {btn, en, oe}) y después del flanco descendente escribe
// las salidas en icarus.txt. sim.js hace un paso por período y escribe lo mismo.
module clk_tb;
    reg  clk = 0;
    reg  [2:0] stim [0:`N-1];
    reg  btn = 0, en = 0, oe = 0;
    wire [3:0] q_div, q_rip, q_neg, q_btn, q_gate, q_wrap, q_lat, q_lat2, bus;
    integer i, fd;

    clk_top dut (.clk(clk), .btn(btn), .en(en), .oe(oe), .q_div(q_div), .q_rip(q_rip),
                 .q_neg(q_neg), .q_btn(q_btn), .q_gate(q_gate), .q_wrap(q_wrap),
                 .q_lat(q_lat), .q_lat2(q_lat2), .bus(bus));

    initial begin
        $readmemh("stim.hex", stim);
        fd = $fopen("icarus.txt", "w");
        for (i = 0; i < `N; i = i + 1) begin
            {btn, en, oe} = stim[i];
            #5 clk = 1;
            #5 clk = 0;
            #1 $fdisplay(fd, "%h %h %h %h %h %h %h %h %b", q_div, q_rip, q_neg, q_btn, q_gate, q_wrap, q_lat, q_lat2, bus);
        end
        $fclose(fd);
        $finish;
    end
endmodule
