`default_nettype none

// PLL desde el oscilador de 12 MHz (pin 20, puente OSC) a 48 MHz, con los valores de
// `icepll -i 12 -o 48`. Un contador en el clock del PLL hace parpadear el LED azul.
module top_pll (
    input  wire clk12,
    output wire led_blue
);
    wire clk, lock;
    SB_PLL40_PAD #(.FEEDBACK_PATH("SIMPLE"), .DIVR(4'b0000), .DIVF(7'b0111111), .DIVQ(3'b100),
                   .FILTER_RANGE(3'b001))
        pll (.PACKAGEPIN(clk12), .PLLOUTGLOBAL(clk), .LOCK(lock), .RESETB(1'b1), .BYPASS(1'b0));

    reg [21:0] n = 22'd0;
    always @(posedge clk) if (lock) n <= n + 22'd1;
    assign led_blue = ~n[21];
endmodule
